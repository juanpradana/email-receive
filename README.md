# email-receive

REST API self-hosted untuk menerima email dari **Cloudflare Email Routing / Email Workers**, menyimpannya per tenant berdasarkan domain penerima, lalu mendorong webhook bertanda tangan untuk automation.

- Email Worker mem-POST MIME mentah ke `POST /v1/ingest` dengan HMAC.
- API menyimpan `.eml` secara atomik, mencatat metadata di SQLite, lalu mem-parsing MIME secara asinkron.
- Tenant membaca pesan dengan API key ber-scope dan mendaftarkan webhook; dispatcher outbox mengirim event dengan retry.

## Arsitektur singkat

```
Internet mail ──> Cloudflare Email Routing ──> Email Worker (worker/) ──HTTPS+HMAC──> Fastify API
                                                                                  ├─ data/raw/*.eml   (sumber kebenaran)
                                                                                  ├─ data/html/*.html
                                                                                  ├─ data/att/*
                                                                                  └─ SQLite (metadata, outbox webhook)
                                                                                           │
                                                                       webhook bertanda tangan ◀── automation
```

## Kebutuhan

- Node.js 22+ atau Docker
- Domain yang diarahkan ke Cloudflare (Email Routing) untuk produksi
- HTTPS publik untuk API (Caddy atau reverse proxy lain); endpoint publik tidak boleh HTTP biasa

## Konfigurasi

Salin `.env.example` menjadi `.env` lalu isi:

| Variabel | Wajib | Default | Keterangan |
|---|---|---|---|
| `PUBLIC_BASE_URL` | ya | — | URL HTTPS publik API, dipakai untuk URL mentah/attachment di payload webhook |
| `INGEST_HMAC_SECRET` | ya | — | Minimal 32 karakter; dipakai Worker dan API |
| `ADMIN_BOOTSTRAP_TOKEN` | ya | — | Minimal 16 karakter; header `Authorization: Bearer …` untuk route admin |
| `SIGNED_URL_SECRET` | ya | — | Minimal 32 karakter; disiapkan untuk URL bertanda tangan |
| `DATA_DIR` | tidak | `./data` | Akar file `.eml`, HTML, attachment; di container memakai `/data` |
| `DB_PATH` | tidak | `<DATA_DIR>/email.db` | Lokasi SQLite |
| `PORT` / `HOST` | tidak | `3000` / `0.0.0.0` | Bind API |
| `MAX_MESSAGE_BYTES` | tidak | `26214400` (25 MiB) | Email lebih besar → `413` |
| `DEDUPE_WINDOW_HOURS` | tidak | `24` | Jendela dedupe `tenant_id + sha256(raw)` |
| `WEBHOOK_ALLOW_PRIVATE` | tidak | `false` | `true` hanya untuk pengembangan; produksi wajib `false` |
| `WEBHOOK_MAX_ATTEMPTS` | tidak | `8` | Setelah itu delivery menjadi `dead` |
| `RETENTION_DAYS` | tidak | `0` | `0` = simpan selamanya |
| `LOG_LEVEL` | tidak | `info` | Level pino |

## Menjalankan

```bash
npm install
npm run build
npm start            # node dist/server.js
# atau pengembangan:
npm run dev
```

Dengan Docker:

```bash
cp .env.example .env   # isi nilai sungguhan
docker compose up -d --build
curl -fsS https://mail.example.com/healthz
curl -fsS https://mail.example.com/readyz
```

Image berjalan sebagai user non-root (`10001`), volume `/data`, root filesystem read-only, dan healthcheck memanggil `/readyz`. Reverse proxy contoh ada di `Caddyfile.example`.

## Provisioning tenant

Tenant dipilih dari **domain penerima** (`X-Envelope-To`). Domain yang tidak terdaftar → `404` dan Worker tidak menganggapnya sukses.

```bash
API=https://mail.example.com
ADMIN="Authorization: Bearer $ADMIN_BOOTSTRAP_TOKEN"

# 1) buat tenant
curl -fsS -X POST "$API/v1/admin/tenants" -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"name":"Acme"}'
# → { "tenant": { "id": "...", "name": "Acme", ... } }

# 2) daftarkan domain yang akan menerima email
curl -fsS -X POST "$API/v1/admin/tenants/<TENANT_ID>/domains" -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"domain":"mail.acme.test"}'

# 3) buat API key (plaintext hanya muncul sekali)
curl -fsS -X POST "$API/v1/admin/tenants/<TENANT_ID>/keys" -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"name":"automation","scopes":["read","admin"]}'
```

API key disimpan sebagai hash scrypt; server tidak pernah menyimpan plaintext. Scope `read` cukup untuk membaca pesan; `admin` diperlukan untuk menghapus pesan dan mengelola webhook.

## Setup Cloudflare Email Routing + Worker

### 1. Autentikasi Wrangler

`npx wrangler login` memakai OAuth dengan callback ke `localhost:8976`. Di sebagian lingkungan Windows, Wrangler hanya bind ke IPv6 (`::1`) sementara browser membuka callback lewat IPv4 (`127.0.0.1`), sehingga muncul `Timed out waiting for authorization code` meskipun otorisasi di browser sudah selesai.

Jika itu terjadi, pakai API Token (jangan simpan token di repository):

```bash
# Bash / macOS / Linux
export CLOUDFLARE_API_TOKEN="<token>"
npx wrangler whoami      # verifikasi akun yang terdeteksi
```

```powershell
# Windows PowerShell
$env:CLOUDFLARE_API_TOKEN = "<token>"
npx wrangler whoami
```

Buat token di **My Profile → API Tokens → Create Token** dengan permission berikut:

| Scope | Permission | Wajib untuk |
|---|---|---|
| Account | Workers Scripts → Edit | `wrangler deploy`, `secret put` |
| Account | Workers Routes → Edit | deploy trigger |
| Account | Email Routing → Edit | membuat/mengubah routing rule |
| Zone | Zone → Read | resolve zone dari domain |
| Account | User Details → Read | opsional; hanya agar email akun tampil di `whoami` |

Tanpa **Email Routing → Edit**, `wrangler deploy` tetap berhasil tetapi semua operasi `email routing` gagal dengan `Authentication error [code: 10000]`.

### 2. Deploy Worker

```bash
cd worker
npm install
npx wrangler secret put INGEST_HMAC_SECRET   # nilai HARUS sama persis dengan .env API
npx wrangler deploy
```

Atur `INGEST_URL` (dan opsional `MAX_BYTES`) di `wrangler.toml`. Nilai `INGEST_URL` harus URL publik API, misalnya `https://mail.example.com/v1/ingest`.

Verifikasi:

```bash
npx wrangler secret list          # INGEST_HMAC_SECRET harus muncul
npx wrangler deployments list     # ada versi yang aktif
```

### 3. Arahkan domain tenant ke Worker

Email Routing harus **enabled** dan `synced` untuk zone domain tersebut:

```bash
npx wrangler email routing list
npx wrangler email routing settings <domain>
```

Buat rule wildcard agar **semua** alamat di domain tenant masuk ke Worker:

```bash
npx wrangler email routing rules create <domain> \
  --match-type literal \
  --match-field to \
  --match-value "*@<domain>" \
  --action-type worker \
  --action-value "email-receive-forwarder" \
  --priority 1 \
  --name "email-receive: <domain>"
```

Catatan penting dari API Cloudflare:

- `--action-type worker` dengan `--action-value ""` akan ditolak (`must specify worker id`); nilainya adalah **nama Worker**, bukan tag.
- `--match-value "domain.com"` ditolak (`must specify match email`). Nilai matcher harus berbentuk email. Untuk seluruh domain pakai wildcard `*@domain.com`.
- Rule ini **tidak** membuat DNS atau mengaktifkan Email Routing. Keduanya harus sudah beres sebelum rule dibuat.

**Jangan hapus catch-all yang sudah ada.** Jika zone punya catch-all (misalnya meneruskan semua alamat ke inbox pribadi), rule wildcard tenant berjalan lebih dulu karena priority lebih kecil; catch-all tetap menangani alamat di luar domain tenant.

### 4. Perilaku saat API mati

Worker membaca `message.raw`, menghitung HMAC, lalu POST ke `/v1/ingest`. Email di atas `MAX_BYTES` ditolak dengan `setReject` (bounce).

Saat API mati, Worker mencoba ulang 3 kali (250 ms, 1000 ms, 2500 ms) lalu **melempar error**. Cloudflare menandai pemrosesan gagal sehingga pengirim menerima bounce; tidak ada email yang dilaporkan sukses secara diam-diam. Tidak ada spool lokal.

## Quick start: dari nol sampai membaca email

Urutan lengkap ini sudah dijalankan terhadap instance produksi (provisioning tenant, pembuatan key, pembacaan `/v1/messages`, pendaftaran webhook). Yang **belum** terverifikasi end-to-end adalah pengiriman email nyata lewat SMTP: setelah langkah di bawah, kirim satu email sungguhan ke alamat tenant untuk memastikan rantai Email Routing → Worker → API bekerja. Ganti `API` dengan URL HTTPS publik Anda.

```bash
API=https://mail.example.com
ADMIN="Authorization: Bearer $ADMIN_BOOTSTRAP_TOKEN"   # dari .env server

# ── A. Sebagai admin: siapkan tenant ─────────────────────────
# 1) tenant
curl -fsS -X POST "$API/v1/admin/tenants" -H "$ADMIN" -H 'content-type: application/json' \
  -d '{"name":"Acme"}'
# → { "tenant": { "id": "<TENANT_ID>", "name": "Acme" } }

# 2) domain penerima (harus persis domain yang diarahkan di Email Routing)
curl -fsS -X POST "$API/v1/admin/tenants/<TENANT_ID>/domains" -H "$ADMIN" \
  -H 'content-type: application/json' -d '{"domain":"inbox.acme.test"}'

# 3) API key. plaintext HANYA dikembalikan di response ini — simpan sekarang.
curl -fsS -X POST "$API/v1/admin/tenants/<TENANT_ID>/keys" -H "$ADMIN" \
  -H 'content-type: application/json' -d '{"name":"automation","scopes":["read","admin"]}'
# → { "apiKey": { "id": "...", "prefix": "Ab3dEf9x", "plaintext": "ek_..." } }

# ── B. Sebagai tenant: pakai key ─────────────────────────────
KEY="Authorization: Bearer ek_..."

# kirim email nyata ke alamat apa pun di inbox.acme.test, lalu:
curl -fsS "$API/v1/messages?limit=10" -H "$KEY"
curl -fsS "$API/v1/messages/<MESSAGE_ID>" -H "$KEY"
curl -fsS "$API/v1/messages/<MESSAGE_ID>/raw" -H "$KEY" -o message.eml
```

**Key hilang = tidak bisa dipulihkan.** Yang tersimpan hanya hash scrypt dan `prefix` 8 karakter. Jika plaintext hilang:

```bash
# lihat prefix untuk mengenali key yang mana
curl -fsS "$API/v1/admin/tenants/<TENANT_ID>/keys" -H "$ADMIN"

# buat key baru, lalu cabut yang lama
curl -fsS -X POST "$API/v1/admin/tenants/<TENANT_ID>/keys" -H "$ADMIN" \
  -H 'content-type: application/json' -d '{"name":"replacement","scopes":["read","admin"]}'

# cabut (204); key yang dicabut langsung ditolak 401
curl -fsS -X DELETE "$API/v1/admin/tenants/<TENANT_ID>/keys/<KEY_ID>" -H "$ADMIN"
```

`scopes` boleh dihilangkan saat membuat key — defaultnya `["read"]`.

Scope `read` cukup untuk membaca pesan, raw, dan attachment. Scope `admin` diperlukan untuk `DELETE /v1/messages/:id` dan seluruh endpoint webhook.

### Cek cepat setelah deploy

```bash
curl -fsS "$API/healthz"    # proses hidup
curl -fsS "$API/readyz"     # DB + storage writable

# alur ingest penuh tanpa Cloudflare (lihat bagian "Ingest manual" untuk signature)
# lalu pastikan pesan muncul:
curl -fsS "$API/v1/messages?limit=1" -H "$KEY"
```

### Gejala umum

| Gejala | Penyebab |
|---|---|
| Email tidak muncul di `/v1/messages` | Domain penerima belum didaftarkan di tenant → ingest `404`; Worker akhirnya gagal dan email bounce |
| `Authentication error [code: 10000]` saat `wrangler email routing` | Token tidak punya **Email Routing → Edit** |
| `Timed out waiting for authorization code` | Callback OAuth IPv6 vs IPv4 di Windows; pakai `CLOUDFLARE_API_TOKEN` |
| `must specify match email` | `--match-value` diisi domain; pakai `*@domain` atau alamat lengkap |
| Pesan `status='failed'` tapi raw bisa diunduh | Parsing MIME gagal; raw tetap sumber kebenaran — parse ulang sendiri |
| Webhook tidak pernah datang | Cek `GET /v1/webhooks/:id/deliveries`; `dead` berarti sudah lewat `WEBHOOK_MAX_ATTEMPTS` |

## Ingest manual (curl)

Signature = `HMAC-SHA256(INGEST_HMAC_SECRET, "<timestamp>.<sha256hex(body)>")`, dikirim sebagai `X-Ingest-Signature: t=<timestamp>,v1=<hex>`. Skew yang diterima 300 detik.

```bash
BODY=./mail.eml
TS=$(date +%s)
DIGEST=$(openssl dgst -sha256 -hex "$BODY" | awk '{print $2}')
SIG=$(printf '%s.%s' "$TS" "$DIGEST" | openssl dgst -sha256 -hmac "$INGEST_HMAC_SECRET" -hex | awk '{print $2}')

curl -fsS -X POST "$API/v1/ingest" \
  -H 'content-type: message/rfc822' \
  -H "x-envelope-from: sender@example.test" \
  -H "x-envelope-to: inbox@mail.acme.test" \
  -H "x-ingest-signature: t=$TS,v1=$SIG" \
  --data-binary "@$BODY"
# 202 { "id": "...", "status": "pending", "duplicate": false }
# 200 { "id": "...", "status": "pending", "duplicate": true }  ← retry/duplikat
```

Mengulang body yang sama dalam `DEDUPE_WINDOW_HOURS` mengembalikan id yang sama dan tidak membuat row/file baru.

## Membaca pesan

```bash
KEY="Authorization: Bearer ek_..."

curl -fsS "$API/v1/messages?limit=20" -H "$KEY"
curl -fsS "$API/v1/messages/<ID>" -H "$KEY"
curl -fsS "$API/v1/messages/<ID>/raw" -H "$KEY" -o message.eml
curl -fsS "$API/v1/messages/<ID>/attachments/<ATTACHMENT_ID>" -H "$KEY" -o attachment.bin
curl -fsS -X DELETE "$API/v1/messages/<ID>" -H "$KEY"   # butuh scope admin
```

Setiap query difilter `tenant_id`; key tenant lain selalu mendapat `404` untuk pesan, raw, maupun attachment.

## Webhook

```bash
curl -fsS -X POST "$API/v1/webhooks" -H "$KEY" -H 'content-type: application/json' \
  -d '{"url":"https://automation.example.com/hooks/email","events":["message.received"]}'
# → { "endpoint": { "id", "url", "events", "secret": "whsec_...", "createdAt" } }  (secret hanya sekali)

curl -fsS "$API/v1/webhooks" -H "$KEY"
curl -fsS "$API/v1/webhooks/<ENDPOINT_ID>/deliveries" -H "$KEY"
curl -fsS -X POST "$API/v1/messages/<ID>/redeliver" -H "$KEY"
```

Event `message.received` dikirim setelah parsing selesai. Delivery bersifat **at-least-once**; kegagalan webhook tidak pernah mengubah status email. Backoff: 10 s, 60 s, 5 m, 30 m, 2 h, 6 h, 24 h (+jitter), lalu `dead` setelah `WEBHOOK_MAX_ATTEMPTS`.

URL tujuan wajib HTTPS, tanpa kredensial di URL, dan tidak boleh mengarah ke alamat privat/loopback/metadata. Resolusi DNS diperiksa pada setiap percobaan; redirect tidak diikuti.

### Verifikasi signature

Header `X-Webhook-Signature: t=<unix>,v1=<hmac_sha256_hex>`, dihitung atas `<t>.<raw body>`. Tolak jika selisih waktu terlalu besar.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const [t, v1] = header.split(",").map((part) => part.split("=")[1]);
const expected = createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest("hex");
const ok = Date.now() / 1000 - Number(t) < 300 &&
  timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
```

Payload berisi `event` dan `message` (metadata, snippet, `bodyText` maksimal 20 000 karakter, metadata attachment, `rawUrl`) — tanpa isi biner attachment. URL memakai `PUBLIC_BASE_URL` dan tetap memerlukan API key tenant.

## Retensi dan backup

- `RETENTION_DAYS=0` menyimpan semua. Nilai `N > 0` menghapus pesan lebih tua dari `N` hari (row + raw + HTML + attachment) setiap jam.
- Backup: hentikan container sebentar atau gunakan snapshot volume, lalu salin seluruh isi `/data` (`email.db` **beserta** `email.db-wal`/`email.db-shm` dan folder `raw/`, `html/`, `att/`). Jangan hanya menyalin `email.db` saat server hidup.

## Catatan keamanan dan batasan

- Simpan rahasia hanya di `.env`/secret manager; log API meredaksi `authorization` dan `x-ingest-signature`.
- Raw `.eml` adalah sumber kebenaran. Jika parsing gagal, pesan tetap `status='failed'` dengan raw yang bisa diunduh.
- Body HTML **disimpan** di `data/html/`, tetapi tidak dirender atau disajikan sebagai halaman oleh API — automation harus mengambil raw atau mem-parse ulang bila perlu.
- Response mentah dan attachment dikirim dengan `Content-Disposition: attachment` dan `X-Content-Type-Options: nosniff`.
- API ini tidak mengirim email keluar dan tidak menjadi relay.

## Pengujian

```bash
npm run typecheck
npm test                 # suite API
cd worker && npm test    # suite Email Worker
```

---

## Personal email (inbound + outbound) — `@farzani.my.id`

### Overview

This API supports **full personal email** on a custom domain without upgrading Cloudflare:

| Direction | How it works |
|-----------|--------------|
| **Inbound** | Cloudflare Email Routing rule `to = me@farzani.my.id` → Worker `email-receive-forwarder` → `POST /v1/ingest`. Catch-all Gmail is untouched. |
| **Outbound** | `POST /v1/outbound` → `MailProvider` abstraction → **Resend free tier** (3 000/mo, 100/day). Domain verified via `send.farzani.my.id` subdomain. |
| **Webmail** | React + Vite SPA in `web/`, built to `web/dist`, served by the API at `/`. Auth via tenant API key in localStorage. |

### Setup (manual, one-time)

1. **Resend dashboard** → add `farzani.my.id` → copy the SPF/DKIM/DMARC records.
2. **Cloudflare DNS** → add those records for subdomain `send.farzani.my.id` (do not proxy).
3. **Resend** → create API key → put as `RESEND_API_KEY` in `.env`.
4. **API tenant** → `POST /v1/admin/tenants` → `POST /v1/admin/tenants/:id/domains {domain:"farzani.my.id"}` → `POST /v1/admin/tenants/:id/keys {scopes:["read","admin"]}`.
5. **Cloudflare Email Routing** → rule:
   ```
   wrangler email routing rules create farzani.my.id \
     --match-type literal --match-field to \
     --match-value "me@farzani.my.id" \
     --action-type worker --action-value "email-receive-forwarder" \
     --priority 1 --name "personal inbox: me@farzani.my.id"
   ```
   Priority `1` places it before the existing catch-all.
6. **Test send** (curl or webmail Compose):
   ```
   curl -X POST $BASE/v1/outbound -H "Authorization: Bearer $KEY" \
     -d '{"fromAddr":"me@farzani.my.id","to":["someone@gmail.com"],"subject":"uji","text":"halo"}'
   ```
   Expect `202 {accepted:true}`. The provider rejects unverified domains immediately; status=`failed`, error surfaced in list/detail.
7. **Receive** → email to `me@farzani.my.id` appears in `GET /v1/messages` and in the webmail Inbox.

### Rate limit

Default `OUTBOUND_RATE_LIMIT_PER_HOUR=10` per tenant. Configurable via `.env`. Exceeding returns `429 {error:"outbound_rate_limited"}`. Counters reset at UTC hour boundaries.

### Webmail

```bash
cd web
npm install
npm run build   # produces web/dist
```

Start the API; the SPA is served at `/`. Buka di browser:

1. **Sekali klik setup** — pada layar Connect, klik **“Buat sekarang”**, isi `ADMIN_BOOTSTRAP_TOKEN` server + domain email. Webmail memanggil `/v1/admin/*` untuk membuat tenant + domain + API key, lalu menyimpannya di `localStorage`. Tidak perlu curl manual.
2. Alternatif manual: tempel Base URL + API key `ek_...` + *Default Sender Address*.
3. **Inbox** → daftar pesan masuk + terkirim, filter *Belum dibaca*, badge unread di sidebar, tombol **Tandai semua dibaca**.
4. **Baca** → badan HTML dirender di iframe `sandbox` (script diblokir, gambar remote ditahan sampai diklik), tab **Teks** untuk `text/plain`, daftar **Percakapan** berisi pesan masuk + balasan kita, lampiran, dan header lengkap.
5. **Balas / Balas semua** → composer lengkap (Ke/Cc/Subjek/kutipan), `Reply-To`, `In-Reply-To`, dan `References` diisi server.

### Conversation threading

- Setiap pesan punya `thread_key`. Nilainya berasal dari `In-Reply-To`/`References` bila menunjuk pesan yang kita simpan; jika tidak, fallback ke subjek yang dinormalisasi (`Re:`/`Fwd:`/`[3]` dibuang).
- Pesan keluar memiliki `Message-ID` milik kita sendiri (`<uuid@domain>`) sehingga balasan dari lawan bicara menempel ke percakapan yang benar.
- Endpoint: `GET /v1/messages/:id` (menyertakan `thread`), `GET /v1/threads/:threadKey`, `POST /v1/threads/:threadKey/read`.

### Unread state

`messages.read_at` menyimpan status baca. `GET /v1/messages` mengembalikan `unread` per pesan + `unreadCount`; `POST /v1/messages/:id/read`, `POST /v1/messages/:id/unread`, dan `POST /v1/messages/read-all` mengubahnya.

### Rendered HTML body

`GET /v1/messages/:id/html?images=0|1` mengembalikan dokumen HTML yang sudah disanitasi:
- `<script>`, `<iframe>`, `<form>`, `on*` handler, dan URL `javascript:` dibuang.
- CSP `default-src 'none'; script-src 'none'` tertanam sebagai `<meta>`; frame-nya juga dipasang tanpa `allow-scripts`.
- Gambar `cid:` disisipkan sebagai `data:` URL (≤256 KB) atau URL bertanda tangan HMAC (lebih besar) sehingga iframe tidak butuh header Authorization.
- Gambar remote diganti pixel 1×1 kecuali pembaca menekan *Tampilkan gambar remote* — mencegah tracking pixel aktif saat email dibuka.

### Operator status

`GET /v1/admin/status` (admin bootstrap token) menjawab “kenapa email tidak masuk / tidak terkirim” dalam satu panggilan:

```bash
curl -fsS https://remail.farzani.my.id/v1/admin/status -H "Authorization: Bearer $ADMIN"
```

Berisi `mailProviderConfigured` (false = `RESEND_API_KEY` kosong), `webmailServed`, `dataDir`/`dbPath`, plus per tenant: `domains`, jumlah API key aktif, `messages`, `unread`, `lastReceivedAt`, dan `outbound {sent,pending,failed}`.

### Deploy ke VPS (tanpa CI)

Build di mesin lokal, kirim artefak, restart container. `public/` tidak dipakai: backend menyajikan `web/dist` langsung.

```bash
# 1) build lokal
npm ci && npm test && npm run build
npm --prefix web ci && npm --prefix web run build

# 2) kirim artefak (ganti user@host dengan VPS-mu)
rsync -avz --delete dist/          user@host:/opt/remail/dist/
rsync -avz --delete web/dist/      user@host:/opt/remail/web/dist/
rsync -avz package.json package-lock.json Dockerfile docker-compose.yml user@host:/opt/remail/

# 3) restart di server
ssh user@host 'cd /opt/remail && docker compose up -d --build && curl -fsS http://127.0.0.1:3000/readyz'

# 4) verifikasi versi baru tersaji
curl -fsS https://remail.farzani.my.id/ | grep -o 'assets/index-[^"]*\.js'
```

Tanpa Docker, cukup `npm ci && npm run build && npm --prefix web ci && npm --prefix web run build && pm2 restart remail` (atau `systemctl restart remail`).

### Smoke test lokal (end-to-end)

`scripts/e2e-probe.mjs` menjalankan seluruh rantai terhadap server lokal: provisioning tenant, ingest MIME multipart (teks + HTML + inline image + tracking pixel + lampiran), list/unread, threading, render HTML tersanitasi, URL bertanda tangan, lalu percobaan balasan.

```bash
npm run build
PORT=3100 node dist/server.js &          # .env sudah dimuat
node scripts/e2e-probe.mjs               # butuh ADMIN_BOOTSTRAP_TOKEN + INGEST_HMAC_SECRET dari .env
```

### Architecture notes

- `RESEND_API_KEY` is a server-side env var — **never reaches the frontend**.
- `SIGNED_URL_SECRET` menandatangani URL lampiran/gambar inline (HMAC atas path + expiry).
- Outbound replies use `POST /v1/messages/:id/reply`; the API builds `In-Reply-To`, `References`, `Reply-To`, `Message-ID` dan menyimpan `thread_key`.
- `POST /v1/outbound/:id/retry` memasukkan ulang pesan `failed`/`bounced` ke antrean; dispatcher juga memulihkan delivery `in_flight` yang macet >5 menit.
- The `MailProvider` interface (`src/services/mail/provider.ts`) lets you swap Resend for Brevo/SMTP2Go/Cloudflare Paid without changing routes.