import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { createApiKeyGuard } from "../auth/apiKey.js";
import { createApiKeysRepo } from "../db/repo/apiKeys.js";
import type { MessageRow } from "../db/repo/messages.js";
import { createMessagesRepo } from "../db/repo/messages.js";
import { createOutboundRepo } from "../db/repo/outbound.js";
import { decodeCursor, encodeCursor } from "../lib/cursor.js";
import { contentDisposition } from "../lib/fsSafe.js";
import { signedQuery, verifySignature } from "../lib/signedUrl.js";
import { renderEmailHtml } from "../services/htmlRender.js";

interface AttachmentRow {
  id: string;
  part_index: number;
  filename: string;
  content_type: string;
  disposition: string | null;
  content_id: string | null;
  is_inline: number;
  size_bytes: number;
  path: string;
}

function toAttachment(row: AttachmentRow) {
  return {
    id: row.id,
    partIndex: row.part_index,
    filename: row.filename,
    contentType: row.content_type,
    disposition: row.disposition,
    contentId: row.content_id,
    isInline: row.is_inline === 1,
    sizeBytes: row.size_bytes,
  };
}

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
  subject: z.string().trim().min(1).optional(),
  unread: z.enum(["true", "false"]).optional(),
});

const signatureQuery = z.object({
  exp: z.coerce.number().int().positive().optional(),
  sig: z.string().optional(),
});

/** Inline images up to this size are embedded as data: URLs in the body. */
const MAX_INLINE_IMAGE_BYTES = 256 * 1024;

export const messageRoutes: FastifyPluginAsync = async (app) => {
  const guard = createApiKeyGuard(createApiKeysRepo(app.deps.db));
  const signedUrlSecret = app.deps.config.signedUrlSecret;

  const messages = () => createMessagesRepo(app.deps.db);
  const outbound = () => createOutboundRepo(app.deps.db);

  const findOwned = (tenantId: string, id: string): MessageRow | undefined => messages().findById(tenantId, id);

  const ownerOfMessage = (messageId: string): { tenant_id: string } | undefined =>
    app.deps.db.prepare("SELECT tenant_id FROM messages WHERE id = ? AND deleted_at IS NULL").get(messageId) as
      | { tenant_id: string }
      | undefined;

  const findAttachment = (tenantId: string, messageId: string, attachmentId: string): AttachmentRow | undefined =>
    app.deps.db
      .prepare(
        `SELECT a.* FROM attachments a
         JOIN messages m ON m.id = a.message_id
         WHERE m.tenant_id = ? AND m.id = ? AND m.deleted_at IS NULL AND a.id = ?`,
      )
      .get(tenantId, messageId, attachmentId) as AttachmentRow | undefined;

  const recipients = (messageId: string, kind: "to" | "cc" | "bcc") =>
    app.deps.db
      .prepare("SELECT address, name FROM message_recipients WHERE message_id = ? AND kind = ? ORDER BY rowid")
      .all(messageId, kind) as Array<{ address: string; name: string | null }>;

  /**
   * Rendered mail bodies and inline images are loaded by the browser without
   * an Authorization header, so those two routes also accept an HMAC-signed
   * URL. Every other route stays bearer-only.
   */
  const authenticateOrSigned = (canonicalPath: (request: FastifyRequest) => string) =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const query = signatureQuery.safeParse(request.query);
      if (query.success && query.data.exp && query.data.sig) {
        const path = canonicalPath(request);
        if (verifySignature(signedUrlSecret, path, query.data.exp, query.data.sig)) {
          const { id } = request.params as { id?: string };
          const owner = id ? ownerOfMessage(id) : undefined;
          if (owner) {
            request.auth = { tenantId: owner.tenant_id, keyId: "signed-url", scopes: ["read"] };
            return;
          }
        }
      }
      await guard.authenticate(request, reply);
    };

  app.get("/v1/messages", { preHandler: guard.authenticate }, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_query" });
    }
    const { limit, cursor, from, to, subject, unread } = parsed.data;
    let decoded;
    if (cursor) {
      try {
        decoded = decodeCursor(cursor);
      } catch {
        return reply.code(400).send({ error: "invalid_cursor" });
      }
    }

    const tenantId = request.auth!.tenantId;
    const rows = messages().list(tenantId, {
      limit: limit + 1,
      cursor: decoded,
      from,
      to,
      subject,
      unread: unread === undefined ? undefined : unread === "true",
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);

    return {
      messages: page.map((row) => ({
        id: row.id,
        envelopeFrom: row.envelope_from,
        envelopeTo: row.envelope_to,
        recipientDomain: row.recipient_domain,
        subject: row.subject,
        fromAddr: row.from_addr,
        fromName: row.from_name,
        receivedAt: row.received_at,
        sizeBytes: row.size_bytes,
        snippet: row.snippet,
        status: row.status,
        unread: row.read_at === null,
        threadKey: row.thread_key,
        createdAt: row.created_at,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor({ receivedAt: last.received_at, id: last.id }) : null,
      unreadCount: messages().countUnread(tenantId),
    };
  });

  app.post("/v1/messages/read-all", { preHandler: [guard.authenticate, guard.requireAdmin] }, async (request) => {
    const tenantId = request.auth!.tenantId;
    const result = app.deps.db
      .prepare("UPDATE messages SET read_at = ? WHERE tenant_id = ? AND read_at IS NULL AND deleted_at IS NULL")
      .run(new Date().toISOString(), tenantId);
    return { updated: result.changes, unreadCount: 0 };
  });

  app.get("/v1/messages/:id", { preHandler: guard.authenticate }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const tenantId = request.auth!.tenantId;
    const row = findOwned(tenantId, id);
    if (!row) return reply.code(404).send({ error: "message_not_found" });

    const attachmentRows = app.deps.db
      .prepare("SELECT * FROM attachments WHERE message_id = ? ORDER BY part_index")
      .all(id) as AttachmentRow[];

    return {
      message: {
        id: row.id,
        envelopeFrom: row.envelope_from,
        envelopeTo: row.envelope_to,
        recipientDomain: row.recipient_domain,
        messageIdHeader: row.message_id_header,
        inReplyTo: row.in_reply_to,
        references: row.references_header,
        threadKey: row.thread_key,
        subject: row.subject,
        fromAddr: row.from_addr,
        fromName: row.from_name,
        to: recipients(row.id, "to"),
        cc: recipients(row.id, "cc"),
        receivedAt: row.received_at,
        sizeBytes: row.size_bytes,
        snippet: row.snippet,
        bodyText: row.body_text,
        hasHtml: row.html_path !== null,
        unread: row.read_at === null,
        readAt: row.read_at,
        status: row.status,
        error: row.error,
        createdAt: row.created_at,
        attachments: attachmentRows.map(toAttachment),
        thread: row.thread_key ? threadOf(tenantId, row.thread_key) : [],
      },
    };
  });

  /** Rendered, sanitized HTML body for the sandboxed reader pane. */
  app.get<{ Params: { id: string }; Querystring: { images?: string } }>(
    "/v1/messages/:id/html",
    {
      preHandler: authenticateOrSigned((request) => `/v1/messages/${(request.params as { id: string }).id}/html`),
    },
    async (request, reply) => {
      const { id } = z.object({ id: z.string() }).parse(request.params);
      const row = findOwned(request.auth!.tenantId, id);
      if (!row) return reply.code(404).send({ error: "message_not_found" });
      if (!row.html_path) return reply.code(404).send({ error: "html_not_found" });

      const raw = await app.deps.storage.read(row.html_path).catch(() => undefined);
      if (!raw) return reply.code(404).send({ error: "html_not_found" });

      /**
       * Inline parts: small images are embedded as `data:` URLs (immune to
       * sandbox/CSP origin quirks); anything large falls back to a signed URL
       * so the frame can still load it without a bearer token.
       */
      const inline = app.deps.db
        .prepare(
          "SELECT id, content_id, path, content_type, size_bytes FROM attachments WHERE message_id = ? AND content_id IS NOT NULL",
        )
        .all(id) as Array<{ id: string; content_id: string; path: string; content_type: string; size_bytes: number }>;
      const inlineImages = new Map<string, string>();
      for (const part of inline) {
        let url: string | null = null;
        if (part.content_type.startsWith("image/") && part.size_bytes <= MAX_INLINE_IMAGE_BYTES) {
          const bytes = await app.deps.storage.read(part.path).catch(() => undefined);
          if (bytes) url = `data:${part.content_type};base64,${bytes.toString("base64")}`;
        }
        if (!url) {
          const path = `/v1/messages/${id}/attachments/${part.id}`;
          url = `${path}?${signedQuery(signedUrlSecret, path)}`;
        }
        inlineImages.set(part.content_id, url);
        inlineImages.set(part.content_id.replace(/^<|>$/g, ""), url);
      }

      const html = renderEmailHtml(raw.toString("utf8"), {
        inlineImages,
        allowRemoteImages: request.query.images === "1",
      });

      // The explicit origin keeps signed-URL inline images loadable even when
      // the reader mounts the body from a blob document.
      const proto = String(request.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim() || request.protocol;
      const host = request.headers.host;
      const origin = host ? `${proto}://${host}` : "";

      return reply
        .header("content-type", "text/html; charset=utf-8")
        .header("cache-control", "no-store")
        .header("x-content-type-options", "nosniff")
        .header(
          "content-security-policy",
          `default-src 'none'; img-src 'self' data:${origin ? ` ${origin}` : ""}; style-src 'unsafe-inline'; script-src 'none'`,
        )
        .send(html);
    },
  );

  app.get("/v1/messages/:id/raw", { preHandler: guard.authenticate }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const row = findOwned(request.auth!.tenantId, id);
    if (!row) return reply.code(404).send({ error: "message_not_found" });
    const bytes = await app.deps.storage.read(row.raw_path).catch(() => undefined);
    if (!bytes) return reply.code(404).send({ error: "raw_not_found" });
    return reply
      .header("content-type", "message/rfc822")
      .header("content-disposition", contentDisposition(`${row.id}.eml`))
      .header("x-content-type-options", "nosniff")
      .send(bytes);
  });

  app.get<{ Params: { id: string; attachmentId: string }; Querystring: { exp?: string; sig?: string } }>(
    "/v1/messages/:id/attachments/:attachmentId",
    {
      preHandler: authenticateOrSigned(
        (request) =>
          `/v1/messages/${(request.params as { id: string }).id}/attachments/${(request.params as { attachmentId: string }).attachmentId}`,
      ),
    },
    async (request, reply) => {
      const { id, attachmentId } = z.object({ id: z.string(), attachmentId: z.string() }).parse(request.params);
      const attachment = findAttachment(request.auth!.tenantId, id, attachmentId);
      if (!attachment) return reply.code(404).send({ error: "attachment_not_found" });
      const bytes = await app.deps.storage.read(attachment.path).catch(() => undefined);
      if (!bytes) return reply.code(404).send({ error: "attachment_not_found" });
      // Signed requests come from a rendered body (inline image); bearer
      // requests are an explicit download.
      const inline = request.query.exp !== undefined && request.query.sig !== undefined;
      return reply
        .header("content-type", attachment.content_type || "application/octet-stream")
        .header("content-disposition", contentDisposition(attachment.filename, inline ? "inline" : "attachment"))
        .header("x-content-type-options", "nosniff")
        .send(bytes);
    },
  );

  app.post("/v1/messages/:id/read", { preHandler: guard.authenticate }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const tenantId = request.auth!.tenantId;
    const row = findOwned(tenantId, id);
    if (!row) return reply.code(404).send({ error: "message_not_found" });
    messages().setRead(tenantId, id, true);
    return { id, unread: false, unreadCount: messages().countUnread(tenantId) };
  });

  app.post("/v1/messages/:id/unread", { preHandler: guard.authenticate }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const tenantId = request.auth!.tenantId;
    const row = findOwned(tenantId, id);
    if (!row) return reply.code(404).send({ error: "message_not_found" });
    messages().setRead(tenantId, id, false);
    return { id, unread: true, unreadCount: messages().countUnread(tenantId) };
  });

  app.delete("/v1/messages/:id", { preHandler: [guard.authenticate, guard.requireAdmin] }, async (request, reply) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const tenantId = request.auth!.tenantId;
    const row = findOwned(tenantId, id);
    if (!row) return reply.code(404).send({ error: "message_not_found" });

    const attachmentRows = app.deps.db.prepare("SELECT path FROM attachments WHERE message_id = ?").all(id) as Array<{
      path: string;
    }>;
    const files = [row.raw_path, ...attachmentRows.map((attachment) => attachment.path)];
    if (row.html_path) files.push(row.html_path);

    messages().deleteHard(row.id);
    for (const file of files) {
      await app.deps.storage.delete(file).catch(() => undefined);
    }
    return reply.code(204).send();
  });

  /**
   * One conversation, oldest first, mixing what arrived with what we sent —
   * this is what the reader shows under the message.
   */
  function threadOf(tenantId: string, threadKey: string) {
    const inbound = messages()
      .list(tenantId, { threadKey, limit: 100 })
      .map((row) => ({
        direction: "in" as const,
        id: row.id,
        subject: row.subject,
        from: row.from_name || row.from_addr || row.envelope_from,
        to: recipients(row.id, "to").map((entry) => entry.address),
        at: row.received_at,
        snippet: row.snippet,
        unread: row.read_at === null,
        status: row.status,
      }));

    const sent = outbound()
      .listByTenant(tenantId, { threadKey, limit: 100 })
      .map((row) => ({
        direction: "out" as const,
        id: row.id,
        subject: row.subject,
        from: row.from_addr,
        to: JSON.parse(row.to_json) as string[],
        at: row.created_at,
        snippet: row.text ? row.text.replace(/\s+/g, " ").trim().slice(0, 200) : null,
        unread: false,
        status: row.status,
      }));

    return [...inbound, ...sent].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-100);
  }

  app.get("/v1/threads/:threadKey", { preHandler: guard.authenticate }, async (request, reply) => {
    const { threadKey } = z.object({ threadKey: z.string().min(1) }).parse(request.params);
    const items = threadOf(request.auth!.tenantId, threadKey);
    if (items.length === 0) return reply.code(404).send({ error: "thread_not_found" });
    return { threadKey, items };
  });

  app.post("/v1/threads/:threadKey/read", { preHandler: guard.authenticate }, async (request) => {
    const { threadKey } = z.object({ threadKey: z.string().min(1) }).parse(request.params);
    const tenantId = request.auth!.tenantId;
    const updated = messages().markThreadRead(tenantId, threadKey);
    return { threadKey, updated, unreadCount: messages().countUnread(tenantId) };
  });
};