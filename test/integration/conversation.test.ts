import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { generateApiKey } from "../../src/auth/apiKey.js";
import { loadConfig } from "../../src/config.js";
import { openDb } from "../../src/db/client.js";
import { migrate } from "../../src/db/migrate.js";
import { createApiKeysRepo } from "../../src/db/repo/apiKeys.js";
import { createMessagesRepo } from "../../src/db/repo/messages.js";
import { createOutboundRepo } from "../../src/db/repo/outbound.js";
import { createTenantsRepo } from "../../src/db/repo/tenants.js";
import { normalizeSubject, parseMessageIds, subjectThreadKey, withReplyPrefix } from "../../src/lib/threading.js";
import { signPath, verifySignature } from "../../src/lib/signedUrl.js";
import { renderEmailHtml } from "../../src/services/htmlRender.js";
import { createLocalStorage } from "../../src/services/storage.js";
import { processPending } from "../../src/services/pipeline.js";
import type { MailProvider, MailProviderInput } from "../../src/services/mail/provider.js";

let root: string;
let db: Database.Database;
let app: ReturnType<typeof buildApp>;
let storage: ReturnType<typeof createLocalStorage>;
let sent: MailProviderInput[];
let provider: MailProvider;
const signedSecret = "b".repeat(32);

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "email-receive-conv-"));
  db = openDb(path.join(root, "test.db"));
  migrate(db);
  storage = createLocalStorage(root);
  sent = [];
  provider = {
    async send(input) {
      sent.push(input);
      return { accepted: true, resendMessageId: `r-${sent.length}` };
    },
  };
  app = buildApp({
    config: loadConfig({
      INGEST_HMAC_SECRET: "s".repeat(32),
      ADMIN_BOOTSTRAP_TOKEN: "admin-bootstrap-token",
      SIGNED_URL_SECRET: signedSecret,
      PUBLIC_BASE_URL: "https://mail.example.test",
      DATA_DIR: root,
    }),
    db,
    storage,
    mailProvider: provider,
  });
});

afterEach(async () => {
  await app.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function tenant(name = "Acme"): { id: string; key: string } {
  const repo = createTenantsRepo(db);
  const created = repo.createTenant(name);
  repo.addDomain(created.id, "acme.test");
  const generated = generateApiKey();
  createApiKeysRepo(db).create({
    tenantId: created.id,
    name: "key",
    prefix: generated.prefix,
    keyHash: generated.hash,
    scopes: ["read", "admin"],
  });
  return { id: created.id, key: generated.plaintext };
}

/** Inserts a stored inbound message with an optional HTML part on disk. */
function inbound(
  tenantId: string,
  options: {
    id: string;
    subject: string;
    html?: string;
    messageIdHeader?: string;
    inReplyTo?: string;
    receivedAt?: string;
    threadKey?: string | null;
    to?: string;
  } = { id: "m1", subject: "Hello" },
): string {
  const rawPath = path.join(root, `${options.id}.eml`);
  writeFileSync(rawPath, "raw");
  createMessagesRepo(db).insert({
    id: options.id,
    tenantId,
    envelopeFrom: "sender@external.test",
    envelopeTo: options.to ?? "me@acme.test",
    recipientDomain: "acme.test",
    sha256: options.id,
    receivedAt: options.receivedAt ?? "2026-11-20T10:00:00.000Z",
    sizeBytes: 3,
    rawPath,
    status: "stored",
  });
  db.prepare(
    `UPDATE messages SET subject = ?, from_addr = ?, from_name = ?, body_text = ?, message_id_header = ?,
       in_reply_to = ?, thread_key = ?, read_at = NULL WHERE id = ?`,
  ).run(
    options.subject,
    "Sender <sender@external.test>",
    "Sender",
    "body text",
    options.messageIdHeader ?? null,
    options.inReplyTo ?? null,
    options.threadKey ?? subjectThreadKey(options.subject),
    options.id,
  );
  return options.id;
}

async function setHtml(messageId: string, html: string) {
  const htmlPath = await storage.putHtml(messageId, html);
  db.prepare("UPDATE messages SET html_path = ? WHERE id = ?").run(htmlPath, messageId);
  return htmlPath;
}

function addAttachment(messageId: string, contentId: string): string {
  const id = `${messageId}-att`;
  writeFileSync(path.join(root, `${id}.png`), Buffer.from("89504e47", "hex"));
  db.prepare(
    `INSERT INTO attachments (id, message_id, part_index, filename, content_type, disposition, content_id, is_inline, size_bytes, path)
     VALUES (?, ?, 0, 'logo.png', 'image/png', 'inline', ?, 1, 4, ?)`,
  ).run(id, messageId, contentId, path.join(root, `${id}.png`));
  return id;
}

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

describe("threading helpers", () => {
  it("normalizes reply and forward prefixes", () => {
    expect(normalizeSubject("Re: Fwd: Re: [3] Invoice")).toBe("invoice");
    expect(normalizeSubject("RE: re: Re:")).toBeNull();
    expect(withReplyPrefix("Re: x")).toBe("Re: x");
    expect(withReplyPrefix("x")).toBe("Re: x");
    expect(withReplyPrefix(null)).toBe("Re:");
  });

  it("extracts message ids from a References chain", () => {
    expect(parseMessageIds("  <a@x> <b@y>\t<c@z> ")).toEqual(["<a@x>", "<b@y>", "<c@z>"]);
    expect(parseMessageIds(null)).toEqual([]);
  });
});

describe("rendered HTML body", () => {
  it("strips active content and blocks remote images by default", () => {
    const html = renderEmailHtml(
      `<body><script>alert(1)</script><img src="https://tracker.test/p.gif" onerror="alert(2)">
       <a href="javascript:alert(3)">x</a><iframe src="https://evil.test"></iframe><p onclick="x()">hi</p></body>`,
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("tracker.test");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("onclick");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("hi");
  });

  it("keeps remote images when the reader opts in", () => {
    const html = renderEmailHtml(`<img src="https://cdn.test/a.png">`, { allowRemoteImages: true });
    expect(html).toContain("https://cdn.test/a.png");
  });

  it("rewrites cid: images to the provided inline URL", () => {
    const html = renderEmailHtml(`<img src="cid:logo@acme">`, {
      inlineImages: new Map([["logo@acme", "/v1/messages/m1/attachments/a1?exp=1&sig=s"]]),
    });
    expect(html).toContain("/v1/messages/m1/attachments/a1?exp=1&amp;sig=s");
  });
});

describe("signed URLs", () => {
  it("verifies only the exact path and a live expiry", () => {
    const signature = signPath(signedSecret, "/v1/messages/m1/html", 4_000_000_000);
    expect(verifySignature(signedSecret, "/v1/messages/m1/html", 4_000_000_000, signature)).toBe(true);
    expect(verifySignature(signedSecret, "/v1/messages/m2/html", 4_000_000_000, signature)).toBe(false);
    expect(verifySignature(signedSecret, "/v1/messages/m1/html", 1, signature)).toBe(false);
  });
});

describe("unread state", () => {
  it("tracks unread counts and read markers", async () => {
    const acme = tenant();
    inbound(acme.id, { id: "m1", subject: "First" });
    inbound(acme.id, { id: "m2", subject: "Second" });

    const list = await app.inject({ method: "GET", url: "/v1/messages", headers: auth(acme.key) });
    expect(list.json().unreadCount).toBe(2);
    expect(list.json().messages.every((row: { unread: boolean }) => row.unread)).toBe(true);

    const filtered = await app.inject({ method: "GET", url: "/v1/messages?unread=true", headers: auth(acme.key) });
    expect(filtered.json().messages).toHaveLength(2);

    const read = await app.inject({ method: "POST", url: "/v1/messages/m1/read", headers: auth(acme.key) });
    expect(read.json()).toMatchObject({ unread: false, unreadCount: 1 });

    const unread = await app.inject({ method: "POST", url: "/v1/messages/m1/unread", headers: auth(acme.key) });
    expect(unread.json()).toMatchObject({ unread: true, unreadCount: 2 });

    const all = await app.inject({ method: "POST", url: "/v1/messages/read-all", headers: auth(acme.key) });
    expect(all.json()).toMatchObject({ updated: 2, unreadCount: 0 });
  });
});

describe("conversation view", () => {
  it("groups an outbound reply and the answer to it into one thread", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, {
      id: "m1",
      subject: "Project update",
      messageIdHeader: "<orig@external.test>",
      threadKey: subjectThreadKey("Project update"),
    });

    // 1) We reply: the outbound row must own a Message-ID and inherit the thread.
    const reply = await app.inject({
      method: "POST",
      url: `/v1/messages/${messageId}/reply`,
      headers: auth(acme.key),
      payload: { text: "noted, thanks" },
    });
    expect(reply.statusCode).toBe(202);
    const outboundId = reply.json().outboundId as string;
    const threadKey = reply.json().threadKey as string;
    expect(threadKey).toBe(subjectThreadKey("Project update"));

    const outboundRow = createOutboundRepo(db).findById(acme.id, outboundId)!;
    expect(outboundRow.message_id_header).toMatch(/^<.+@acme\.test>$/);
    expect(outboundRow.in_reply_to).toBe("<orig@external.test>");
    expect(JSON.parse(outboundRow.headers_json!)["Message-ID"]).toBe(outboundRow.message_id_header);
    expect(sent[0]!.headers!["In-Reply-To"]).toBe("<orig@external.test>");
    expect(sent[0]!.subject).toBe("Re: Project update");

    // 2) The other side answers our reply: the new inbound mail joins the thread
    //    through In-Reply-To, even though the subject was rewritten.
    const raw = Buffer.from(
      [
        "From: sender@external.test",
        "To: me@acme.test",
        `Subject: Re: Project update`,
        `In-Reply-To: ${outboundRow.message_id_header}`,
        `References: <orig@external.test> ${outboundRow.message_id_header}`,
        `Message-ID: <answer-1@external.test>`,
        "Content-Type: text/plain",
        "",
        "sounds good",
      ].join("\r\n"),
    );
    const rawPath = await storage.putRaw("answer-1", raw);
    createMessagesRepo(db).insert({
      id: "answer-1",
      tenantId: acme.id,
      envelopeFrom: "sender@external.test",
      envelopeTo: "me@acme.test",
      recipientDomain: "acme.test",
      sha256: "answer-1",
      receivedAt: new Date(Date.now() + 60_000).toISOString(),
      sizeBytes: raw.length,
      rawPath,
    });
    await processPending(db, storage, 10);

    const answerThread = db.prepare("SELECT thread_key FROM messages WHERE id = 'answer-1'").get() as {
      thread_key: string;
    };
    expect(answerThread.thread_key).toBe(threadKey);

    const detail = await app.inject({ method: "GET", url: `/v1/messages/${messageId}`, headers: auth(acme.key) });
    const thread = detail.json().message.thread as Array<{ direction: string; id: string }>;
    expect(thread.map((item) => `${item.direction}:${item.id}`)).toEqual([
      "in:m1",
      `out:${outboundId}`,
      "in:answer-1",
    ]);

    const threadRoute = await app.inject({
      method: "GET",
      url: `/v1/threads/${encodeURIComponent(threadKey)}`,
      headers: auth(acme.key),
    });
    expect(threadRoute.statusCode).toBe(200);
    expect(threadRoute.json().items).toHaveLength(3);
  });

  it("Reply-All copies the other recipients and drops our own addresses", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, { id: "m1", subject: "Team sync", messageIdHeader: "<sync@external.test>" });
    const insert = db.prepare("INSERT INTO message_recipients (message_id, kind, address, name) VALUES (?, ?, ?, NULL)");
    insert.run(messageId, "to", "me@acme.test");
    insert.run(messageId, "cc", "colleague@external.test");
    insert.run(messageId, "cc", "other@acme.test");

    const res = await app.inject({
      method: "POST",
      url: `/v1/messages/${messageId}/reply`,
      headers: auth(acme.key),
      payload: { text: "ok", replyAll: true },
    });

    expect(res.statusCode).toBe(202);
    expect(sent[0]!.to).toEqual(["sender@external.test"]);
    expect(sent[0]!.cc).toEqual(["colleague@external.test"]);
  });

  it("rejects an empty reply body", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, { id: "m1", subject: "Hello" });
    const res = await app.inject({
      method: "POST",
      url: `/v1/messages/${messageId}/reply`,
      headers: auth(acme.key),
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("sends from the identity the client chooses when the original arrived on another domain", async () => {
    const acme = tenant();
    createTenantsRepo(db).addDomain(acme.id, "mail.acme.test");
    const messageId = inbound(acme.id, {
      id: "m1",
      subject: "Arrived on a subdomain",
      messageIdHeader: "<sub@external.test>",
      to: "inbox@mail.acme.test",
    });

    const res = await app.inject({
      method: "POST",
      url: `/v1/messages/${messageId}/reply`,
      headers: auth(acme.key),
      payload: { text: "halo", fromAddr: "me@acme.test" },
    });

    expect(res.statusCode).toBe(202);
    expect(sent[0]!.fromAddr).toBe("me@acme.test");
  });
});

describe("HTML body endpoint", () => {
  it("serves a sanitized body and embeds small inline images", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, { id: "m1", subject: "Rich mail", messageIdHeader: "<rich@external.test>" });
    addAttachment(messageId, "logo@acme");
    await setHtml(
      messageId,
      `<body><p style="color:red">Hello</p><img src="cid:logo@acme"><img src="https://tracker.test/t.gif"></body>`,
    );

    const res = await app.inject({ method: "GET", url: `/v1/messages/${messageId}/html`, headers: auth(acme.key) });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("Hello");
    expect(res.body).not.toContain("tracker.test");
    expect(res.body).toContain("data:image/png;base64,");
  });

  it("falls back to a signed URL for large inline parts", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, { id: "m1", subject: "Big inline" });
    const attachmentId = `${messageId}-big`;
    const big = Buffer.alloc(300 * 1024, 7);
    writeFileSync(path.join(root, `${attachmentId}.png`), big);
    db.prepare(
      `INSERT INTO attachments (id, message_id, part_index, filename, content_type, disposition, content_id, is_inline, size_bytes, path)
       VALUES (?, ?, 0, 'big.png', 'image/png', 'inline', 'big@acme', 1, ?, ?)`,
    ).run(attachmentId, messageId, big.length, path.join(root, `${attachmentId}.png`));
    await setHtml(messageId, `<body><img src="cid:big@acme"></body>`);

    const res = await app.inject({ method: "GET", url: `/v1/messages/${messageId}/html`, headers: auth(acme.key) });
    expect(res.body).not.toContain("data:image/png;base64,");
    const signed = res.body.match(
      new RegExp(`/v1/messages/${messageId}/attachments/${attachmentId}\\?exp=(\\d+)&amp;sig=([A-Za-z0-9_-]+)`),
    );
    expect(signed).not.toBeNull();
    const [, exp, sig] = signed!;

    const image = await app.inject({
      method: "GET",
      url: `/v1/messages/${messageId}/attachments/${attachmentId}?exp=${exp}&sig=${sig}`,
    });
    expect(image.statusCode).toBe(200);
    expect(image.headers["content-disposition"]).toContain("inline");

    const tampered = await app.inject({
      method: "GET",
      url: `/v1/messages/${messageId}/attachments/${attachmentId}?exp=${exp}&sig=${sig}x`,
    });
    expect(tampered.statusCode).toBe(401);

    const noAuth = await app.inject({ method: "GET", url: `/v1/messages/${messageId}/attachments/${attachmentId}` });
    expect(noAuth.statusCode).toBe(401);
  });

  it("returns 404 when the message has no HTML part", async () => {
    const acme = tenant();
    const messageId = inbound(acme.id, { id: "m1", subject: "Plain only" });
    const res = await app.inject({ method: "GET", url: `/v1/messages/${messageId}/html`, headers: auth(acme.key) });
    expect(res.statusCode).toBe(404);
  });
});
