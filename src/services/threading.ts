import type Database from "better-sqlite3";
import { parseMessageIds, subjectThreadKey } from "../lib/threading.js";

export interface ThreadLookup {
  /** Raw `In-Reply-To` header, if the message carried one. */
  inReplyTo?: string | null;
  /** Raw `References` header. */
  references?: string | null;
  subject?: string | null;
}

/**
 * Resolves which conversation a message belongs to.
 *
 * Preference order:
 *   1. the `thread_key` of any message whose `Message-ID` appears in
 *      `In-Reply-To` / `References` (exact RFC 5322 threading), then
 *   2. a normalized-subject key, so a conversation still groups when the
 *      remote client mangles the reference headers.
 */
export function resolveThreadKey(
  db: Database.Database,
  tenantId: string,
  input: ThreadLookup,
): string | null {
  const ids = [...parseMessageIds(input.inReplyTo), ...parseMessageIds(input.references)].reverse();

  const inbound = db.prepare(
    `SELECT thread_key FROM messages
     WHERE tenant_id = ? AND message_id_header = ? AND thread_key IS NOT NULL
     ORDER BY received_at DESC LIMIT 1`,
  );
  const outbound = db.prepare(
    `SELECT thread_key FROM outbound_messages
     WHERE tenant_id = ? AND message_id_header = ? AND thread_key IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
  );

  for (const id of ids) {
    const fromInbound = inbound.get(tenantId, id) as { thread_key: string } | undefined;
    if (fromInbound?.thread_key) return fromInbound.thread_key;
    const fromOutbound = outbound.get(tenantId, id) as { thread_key: string } | undefined;
    if (fromOutbound?.thread_key) return fromOutbound.thread_key;
  }

  return subjectThreadKey(input.subject);
}
