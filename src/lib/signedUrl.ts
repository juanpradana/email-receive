import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HMAC-signed URL support for resources an <iframe>/<img> must load without
 * an Authorization header (rendered mail bodies and inline `cid:` images).
 *
 * The signature covers both the canonical path and the expiry, so a signature
 * minted for one attachment cannot be replayed against another.
 */

function digest(secret: string, path: string, expiresAt: number): string {
  return createHmac("sha256", secret).update(`${path}\n${expiresAt}`).digest("base64url");
}

export function signPath(secret: string, path: string, expiresAt: number): string {
  return digest(secret, path, expiresAt);
}

export function verifySignature(
  secret: string,
  path: string,
  expiresAt: number,
  signature: string,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(expiresAt) || expiresAt * 1000 < now) return false;
  const expected = Buffer.from(digest(secret, path, expiresAt), "utf8");
  const provided = Buffer.from(signature, "utf8");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

/** Builds `?exp=…&sig=…` for a canonical API path. */
export function signedQuery(secret: string, path: string, ttlSeconds = 60 * 60 * 6): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `exp=${expiresAt}&sig=${signPath(secret, path, expiresAt)}`;
}
