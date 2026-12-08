// End-to-end probe against the local server: provision a tenant, ingest a real
// multipart message (text + HTML + inline image + tracking pixel), then read,
// mark read, build a thread and attempt a reply.
import { readFileSync, writeFileSync } from "node:fs";
import { buildIngestHeader } from "../dist/auth/ingestAuth.js";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);

const BASE = process.env.PROBE_BASE ?? "http://127.0.0.1:3100";
const ADMIN = process.env.ADMIN_BOOTSTRAP_TOKEN ?? env.ADMIN_BOOTSTRAP_TOKEN;
const HMAC = process.env.INGEST_HMAC_SECRET ?? env.INGEST_HMAC_SECRET;

const json = async (res) => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

async function admin(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      authorization: `Bearer ${ADMIN}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await json(res);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

function buildMessage({ messageId, subject, inReplyTo, references, bodyText, html }) {
  const boundary = "b0undary-e2e";
  const related = "rel-e2e";
  const lines = [
    "From: Sender Name <sender@external.test>",
    "To: inbox@acme.test",
    `Subject: ${subject}`,
    `Message-ID: <${messageId}>`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references ? [`References: ${references}`] : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    `Content-Type: multipart/related; boundary="${related}"`,
    "",
    `--${related}`,
    'Content-Type: text/plain; charset="utf-8"',
    "",
    bodyText,
    "",
    `--${related}`,
    'Content-Type: text/html; charset="utf-8"',
    "",
    html,
    "",
    `--${related}`,
    'Content-Type: image/png; name="pixel.png"',
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: inline; filename="pixel.png"',
    "Content-ID: <pixel@acme>",
    "",
    PNG.toString("base64"),
    "",
    `--${related}--`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; name="notes.txt"',
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: attachment; filename="notes.txt"',
    "",
    Buffer.from("attachment body").toString("base64"),
    "",
    `--${boundary}--`,
    "",
  ];
  return Buffer.from(lines.join("\r\n"));
}

async function ingest(bytes, envelopeTo = "inbox@acme.test") {
  const timestamp = Math.floor(Date.now() / 1000);
  const res = await fetch(BASE + "/v1/ingest", {
    method: "POST",
    headers: {
      "content-type": "message/rfc822",
      "x-ingest-signature": buildIngestHeader(HMAC, timestamp, bytes),
      "x-envelope-from": "sender@external.test",
      "x-envelope-to": envelopeTo,
      "x-received-at": new Date().toISOString(),
    },
    body: bytes,
  });
  return { status: res.status, body: await json(res) };
}

/* 1) Provision (idempotent: reuses the tenant that already owns acme.test) */
const tenants = await admin("GET", "/v1/admin/tenants");
let tenantId = tenants.tenants.find((entry) => entry.domains.includes("acme.test"))?.id;
if (!tenantId) {
  const tenant = await admin("POST", "/v1/admin/tenants", { name: "Local E2E" });
  tenantId = tenant.tenant.id;
  try {
    await admin("POST", `/v1/admin/tenants/${tenantId}/domains`, { domain: "acme.test" });
  } catch (error) {
    if (!String(error).includes("domain_already_registered")) throw error;
  }
}
const key = await admin("POST", `/v1/admin/tenants/${tenantId}/keys`, {
  name: "e2e",
  scopes: ["read", "admin"],
});
const apiKey = key.apiKey.plaintext;
console.log("tenant:", tenantId, "key prefix:", apiKey.slice(0, 11) + "…");

/* 2) Ingest two messages: a fresh one, and a reply to it from the other side */
const first = buildMessage({
  messageId: "orig-e2e@external.test",
  subject: "Cek balas email",
  bodyText: "Halo, ini pesan uji dari luar.",
  html: `<div><p>Halo, ini <b>pesan uji</b> dari luar.</p>
         <img src="cid:pixel@acme" alt="inline">
         <img src="https://tracker.example/t.gif" alt="track">
         <script>alert('xss')</script>
         <a href="javascript:alert(1)">klik</a></div>`,
});
const ing = await ingest(first);
console.log("ingest#1:", ing.status, JSON.stringify(ing.body));

const second = buildMessage({
  messageId: "answer-e2e@external.test",
  subject: "Re: Cek balas email",
  inReplyTo: "<orig-e2e@external.test>",
  references: "<orig-e2e@external.test>",
  bodyText: "Balasan kedua dari luar.",
  html: "<p>Balasan kedua dari luar.</p>",
});
const ing2 = await ingest(second);
console.log("ingest#2:", ing2.status, JSON.stringify(ing2.body));

/* 3) List + unread */
const auth = { authorization: `Bearer ${apiKey}` };
await new Promise((resolve) => setTimeout(resolve, 1500));
const list = await json(await fetch(BASE + "/v1/messages", { headers: auth }));
console.log("list:", list.messages.length, "unreadCount:", list.unreadCount);
console.log("subjects:", list.messages.map((m) => `${m.subject}${m.unread ? " *" : ""}`).join(" | "));

/* 4) Detail + thread */
const detail = await json(await fetch(BASE + `/v1/messages/${ing.body.id}`, { headers: auth }));
console.log("detail unread:", detail.message.unread, "hasHtml:", detail.message.hasHtml,
  "attachments:", detail.message.attachments.length, "thread:", detail.message.thread.length,
  "threadKey:", detail.message.threadKey);

/* 5) Sanitized HTML */
const htmlRes = await fetch(BASE + `/v1/messages/${ing.body.id}/html`, { headers: auth });
const html = await htmlRes.text();
console.log("html:", htmlRes.status, "bytes:", html.length,
  "script stripped:", !html.includes("<script"),
  "tracker blocked:", !html.includes("tracker.example"),
  "inline image embedded:", html.includes("data:image/png;base64,") || /attachments\/[^"]+exp=\d+&amp;sig=/.test(html));

const signed = html.match(/\/v1\/messages\/[^"']+attachments\/[^"']+\?exp=\d+&amp;sig=[A-Za-z0-9_-]+/)?.[0];
if (signed) {
  const inline = await fetch(BASE + signed.replace(/&amp;/g, "&"));
  console.log("inline image without header:", inline.status, inline.headers.get("content-disposition"));
}

/* 6) Mark read */
const read = await json(await fetch(BASE + `/v1/messages/${ing.body.id}/read`, { method: "POST", headers: auth }));
console.log("mark read:", JSON.stringify(read));

/* 7) Reply — provider is expected to reject the invalid Resend key */
const reply = await fetch(BASE + `/v1/messages/${ing.body.id}/reply`, {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify({ text: "Ini balasan uji dari webmail.", replyAll: true }),
});
console.log("reply:", reply.status, JSON.stringify(await json(reply)));

/* 8) Outbound detail (header/thread bookkeeping) */
const outbound = await json(await fetch(BASE + "/v1/outbound", { headers: auth }));
const last = outbound.messages[0];
if (last) {
  const outDetail = await json(await fetch(BASE + `/v1/outbound/${last.id}`, { headers: auth }));
  console.log("outbound:", last.subject, "| threadKey:", outDetail.message.threadKey,
    "| messageIdHeader:", outDetail.message.messageIdHeader,
    "| inReplyTo:", outDetail.message.inReplyTo);
}

writeFileSync("e2e-credentials.json", JSON.stringify({ apiKey, tenantId, messageId: ing.body.id }, null, 2));
console.log("wrote e2e-credentials.json");
