import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Message threading helpers.
 *
 * A thread key is the stable identity of one conversation. It is either the
 * key of the message the reply points at (`In-Reply-To` / `References`), or a
 * normalized-subject fallback so a conversation still groups when the other
 * side rewrites the Message-ID headers.
 */

const REPLY_PREFIX =
  /^\s*(?:(?:re|ref|fw|fwd|aw|wg|sv|antw|balas|bt|tr)\s*(?:\[\d+\])?\s*:\s*(?:\[\d+\])?\s*)+/i;

/** Strips every `Re:`/`Fw:`-style prefix and normalizes whitespace + case. */
export function normalizeSubject(subject: string | null | undefined): string | null {
  if (!subject) return null;
  const stripped = subject.replace(REPLY_PREFIX, "").replace(/\s+/g, " ").trim();
  if (!stripped) return null;
  return stripped.toLowerCase();
}

/** Thread key derived from a subject line; null when the subject is empty. */
export function subjectThreadKey(subject: string | null | undefined): string | null {
  const normalized = normalizeSubject(subject);
  return normalized ? `subj:${normalized}` : null;
}

/** Extracts every `<id@host>` token from a header value, in order. */
export function parseMessageIds(value: string | null | undefined): string[] {
  if (!value) return [];
  const matches = value.match(/<[^<>\s]+>/g);
  return matches ? matches.map((item) => item.trim()) : [];
}

/**
 * Generates the `Message-ID` of a message we send. Owning this value is what
 * lets a reply from the other side point back at us via `In-Reply-To`.
 */
export function newMessageIdHeader(domain: string): string {
  const host = domain.trim().toLowerCase() || "localhost";
  return `<${randomUUID()}@${host}>`;
}

/** `Re: subject` without doubling the prefix, and only when a subject exists. */
export function withReplyPrefix(subject: string | null | undefined): string {
  const base = subject?.trim();
  if (!base) return "Re:";
  return /^\s*re\s*:/i.test(base) ? base : `Re: ${base}`;
}

/** `Fwd: subject` without doubling the prefix. */
export function withForwardPrefix(subject: string | null | undefined): string {
  const base = subject?.trim();
  if (!base) return "Fwd:";
  return /^\s*(fwd?|fw)\s*:/i.test(base) ? base : `Fwd: ${base}`;
}
