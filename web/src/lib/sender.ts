import { useEffect, useState } from "react";
import { fetchIdentity } from "./api.js";
import type { Mailbox } from "./mailbox.js";

/**
 * Domains the current key may send from. Any local part on those domains is a
 * valid sender, so the composer only needs the list of domains to build a
 * picker. Cached per base URL + key so switching pages does not refetch.
 */
const cache = new Map<string, string[]>();

function cacheKey(mailbox: Mailbox): string {
  return `${mailbox.baseUrl}|${mailbox.apiKey}`;
}

/** Splits `local@domain` into its two halves. */
export function splitAddress(value: string): { local: string; domain: string } {
  const at = value.lastIndexOf("@");
  if (at <= 0) return { local: value.trim(), domain: "" };
  return { local: value.slice(0, at).trim(), domain: value.slice(at + 1).trim().toLowerCase() };
}

export function joinAddress(local: string, domain: string): string {
  const cleanLocal = local.trim();
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanLocal) return "";
  return cleanDomain ? `${cleanLocal}@${cleanDomain}` : cleanLocal;
}

/**
 * Resolves the sender to preselect: keep the configured address when its
 * domain is allowed, otherwise fall back to the first registered domain.
 */
export function defaultSender(preferred: string, domains: string[]): string {
  const { local, domain } = splitAddress(preferred);
  if (local && domain && (domains.length === 0 || domains.includes(domain))) {
    return joinAddress(local, domain);
  }
  if (domains.length > 0) return joinAddress(local || "me", domains[0]!);
  return preferred.trim();
}

export function useSenderDomains(mailbox: Mailbox | null): string[] {
  const [domains, setDomains] = useState<string[]>(() => {
    if (!mailbox) return [];
    return cache.get(cacheKey(mailbox)) ?? [];
  });

  useEffect(() => {
    if (!mailbox) {
      setDomains([]);
      return;
    }
    const key = cacheKey(mailbox);
    const cached = cache.get(key);
    if (cached) {
      setDomains(cached);
      return;
    }
    let alive = true;
    void fetchIdentity(mailbox)
      .then((identity) => {
        const list = Array.isArray(identity.domains) ? identity.domains.filter(Boolean) : [];
        cache.set(key, list);
        if (alive) setDomains(list);
      })
      .catch(() => {
        if (alive) setDomains([]);
      });
    return () => {
      alive = false;
    };
  }, [mailbox]);

  return domains;
}
