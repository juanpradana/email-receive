import type { Mailbox } from "./mailbox.js";
import type {
  AccountIdentity,
  ComposeInput,
  MessageDetail,
  MessageListItem,
  OutboundDetail,
  OutboundListItem,
  ReplyInput,
} from "./types.js";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

/** Human-readable reason for a failed send, keyed by the server's error code. */
export function describeSendError(code: string | undefined, fallback?: string): string {
  switch (code) {
    case "mail_provider_not_configured":
      return "This server has no mail provider key. Set RESEND_API_KEY in the server .env and restart the container.";
    case "from_addr_not_allowed":
      return "That sender domain is not registered for this account. Pick a domain listed in Settings.";
    case "outbound_rate_limited":
      return "Send quota for this hour is used up. Try again later.";
    case "admin_required":
    case "forbidden":
      return "This API key only has read scope. Create a key with admin scope to send mail.";
    case "validation_error":
      return "The message payload is invalid — check the recipients and the body.";
    case "network_error":
      return "Could not reach the server. Check the base URL and your connection.";
    default:
      return fallback || code || "Sending failed.";
  }
}

function buildUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, "");
  const p = path.replace(/^\/+/, "");
  return b ? `${b}/${p}` : `/${p}`;
}

async function request(mailbox: Mailbox, method: "GET" | "POST" | "DELETE", url: string, body?: unknown) {
  const headers = new Headers();
  if (mailbox.apiKey) {
    headers.set("authorization", `Bearer ${mailbox.apiKey}`);
  }
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }

  const fullUrl = buildUrl(mailbox.baseUrl, url);
  let res: Response;
  try {
    res = await fetch(fullUrl, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiError(0, "network_error", err instanceof Error ? err.message : "Network request failed");
  }

  if (!res.ok) {
    let code = "request_error";
    let message: string | undefined;
    try {
      const json = (await res.json()) as { error?: string; message?: string };
      if (json.error) code = json.error;
      message = json.message;
    } catch {
      // Non-JSON body — keep HTTP status code
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined;
  return res.json() as Promise<unknown>;
}

export async function listMessages(
  mailbox: Mailbox,
  cursor?: string | null,
  limit = 50,
  filter?: { recipient?: string; domain?: string; unread?: boolean }
): Promise<{ messages: MessageListItem[]; nextCursor: string | null; unreadCount: number }> {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  if (cursor) params.set("cursor", cursor);
  if (filter?.recipient) params.set("recipient", filter.recipient);
  if (filter?.domain) params.set("domain", filter.domain);
  if (filter?.unread !== undefined) params.set("unread", String(filter.unread));

  const data = (await request(mailbox, "GET", `/v1/messages?${params.toString()}`)) as {
    messages: MessageListItem[];
    nextCursor?: string | null;
    unreadCount?: number;
  };
  return {
    messages: data.messages || [],
    nextCursor: data.nextCursor ?? null,
    unreadCount: data.unreadCount ?? 0,
  };
}

export async function getMessage(mailbox: Mailbox, id: string): Promise<MessageDetail> {
  const data = (await request(mailbox, "GET", `/v1/messages/${encodeURIComponent(id)}`)) as {
    message: MessageDetail;
  };
  return data.message;
}

export async function deleteMessage(mailbox: Mailbox, id: string): Promise<void> {
  await request(mailbox, "DELETE", `/v1/messages/${encodeURIComponent(id)}`);
}

export function getRawMessageUrl(mailbox: Mailbox, id: string): string {
  return buildUrl(mailbox.baseUrl, `/v1/messages/${encodeURIComponent(id)}/raw`);
}

export async function fetchRawMessage(mailbox: Mailbox, id: string): Promise<string> {
  const url = getRawMessageUrl(mailbox, id);
  const headers = new Headers();
  if (mailbox.apiKey) {
    headers.set("authorization", `Bearer ${mailbox.apiKey}`);
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, "raw_fetch_failed", "Could not load the raw RFC 822 message");
  }
  return res.text();
}

export function getAttachmentDownloadUrl(mailbox: Mailbox, messageId: string, attachmentId: string): string {
  return buildUrl(mailbox.baseUrl, `/v1/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
}

/** Sanitized HTML body, rendered server-side with remote images blocked by default. */
export async function fetchMessageHtml(mailbox: Mailbox, id: string, allowRemoteImages = false): Promise<string> {
  const url = `/v1/messages/${encodeURIComponent(id)}/html${allowRemoteImages ? "?images=1" : ""}`;
  const headers = new Headers();
  if (mailbox.apiKey) headers.set("authorization", `Bearer ${mailbox.apiKey}`);
  const res = await fetch(buildUrl(mailbox.baseUrl, url), { headers });
  if (!res.ok) {
    throw new ApiError(res.status, "html_fetch_failed", "Could not load the HTML body");
  }
  return res.text();
}

export async function markMessageRead(mailbox: Mailbox, id: string, unread = false): Promise<{ unread: boolean; unreadCount: number }> {
  const action = unread ? "unread" : "read";
  return (await request(mailbox, "POST", `/v1/messages/${encodeURIComponent(id)}/${action}`)) as {
    unread: boolean;
    unreadCount: number;
  };
}

export async function markAllRead(mailbox: Mailbox): Promise<{ updated: number }> {
  return (await request(mailbox, "POST", "/v1/messages/read-all")) as { updated: number };
}

export async function markThreadRead(mailbox: Mailbox, threadKey: string): Promise<{ updated: number; unreadCount: number }> {
  return (await request(mailbox, "POST", `/v1/threads/${encodeURIComponent(threadKey)}/read`)) as {
    updated: number;
    unreadCount: number;
  };
}

export async function retryOutbound(mailbox: Mailbox, id: string): Promise<{ outboundId: string; status: string }> {
  return (await request(mailbox, "POST", `/v1/outbound/${encodeURIComponent(id)}/retry`)) as {
    outboundId: string;
    status: string;
  };
}

export async function listOutbound(mailbox: Mailbox, limit = 50): Promise<OutboundListItem[]> {
  const data = (await request(mailbox, "GET", `/v1/outbound?limit=${limit}`)) as {
    messages: OutboundListItem[];
  };
  return data.messages || [];
}

export async function getOutboundDetail(mailbox: Mailbox, id: string): Promise<OutboundDetail> {
  const data = (await request(mailbox, "GET", `/v1/outbound/${encodeURIComponent(id)}`)) as {
    message: OutboundDetail;
  };
  return data.message;
}

export async function sendMessage(
  mailbox: Mailbox,
  input: ComposeInput
): Promise<{ accepted: boolean; outboundId?: string; resendMessageId?: string | null; error?: string }> {
  const data = (await request(mailbox, "POST", "/v1/outbound", input)) as {
    accepted: boolean;
    outboundId?: string;
    resendMessageId?: string | null;
    error?: string;
  };
  return data;
}

export async function sendOutbound(
  mailbox: Mailbox,
  input: ComposeInput
): Promise<{ accepted: boolean; outboundId?: string; resendMessageId?: string | null; error?: string }> {
  const data = (await request(mailbox, "POST", "/v1/outbound", input)) as {
    accepted: boolean;
    outboundId?: string;
    resendMessageId?: string | null;
    error?: string;
  };
  return data;
}

export async function replyTo(
  mailbox: Mailbox,
  messageId: string,
  input: ReplyInput
): Promise<{
  accepted: boolean;
  outboundId?: string;
  resendMessageId?: string | null;
  messageIdHeader?: string;
  threadKey?: string | null;
  error?: string;
  transient?: boolean;
}> {
  const data = (await request(mailbox, "POST", `/v1/messages/${encodeURIComponent(messageId)}/reply`, input)) as {
    accepted: boolean;
    outboundId?: string;
    resendMessageId?: string | null;
    messageId?: string;
    threadKey?: string | null;
    error?: string;
    transient?: boolean;
  };
  return data;
}

export async function checkServerHealth(baseUrl: string): Promise<boolean> {
  try {
    const url = buildUrl(baseUrl, "/healthz");
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

/** Which sender addresses this API key is allowed to use (its tenant's domains). */
export async function fetchIdentity(mailbox: Mailbox): Promise<AccountIdentity> {
  return (await request(mailbox, "GET", "/v1/me")) as AccountIdentity;
}

interface AdminTenant {
  id: string;
  name: string;
  domains: string[];
}

async function adminRequest<T>(baseUrl: string, adminToken: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(buildUrl(baseUrl, path), {
      method,
      headers: {
        authorization: `Bearer ${adminToken}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiError(0, "network_error", err instanceof Error ? err.message : "Could not reach the server");
  }

  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, json.error ?? `http_${res.status}`, json.message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * First-run onboarding: creates (or reuses) a tenant for `domain` and mints a
 * tenant API key, so the webmail can connect without a manual curl session.
 * Only works with the ADMIN_BOOTSTRAP_TOKEN and only against the user's own
 * server.
 */
export async function adminSetupMailbox(
  baseUrl: string,
  adminToken: string,
  input: { tenantName: string; domain: string; keyName?: string }
): Promise<{ apiKey: string; tenantId: string; domain: string }> {
  const domain = input.domain.trim().toLowerCase();
  const tenants = await adminRequest<{ tenants: AdminTenant[] }>(baseUrl, adminToken, "GET", "/v1/admin/tenants");
  let tenant = tenants.tenants.find((entry) => entry.domains.some((value) => value.toLowerCase() === domain));

  if (!tenant) {
    const created = await adminRequest<{ tenant: { id: string; name: string } }>(baseUrl, adminToken, "POST", "/v1/admin/tenants", {
      name: input.tenantName.trim() || domain,
    });
    tenant = { id: created.tenant.id, name: created.tenant.name, domains: [] };
    try {
      await adminRequest(baseUrl, adminToken, "POST", `/v1/admin/tenants/${encodeURIComponent(tenant.id)}/domains`, { domain });
      tenant.domains = [domain];
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      const again = await adminRequest<{ tenants: AdminTenant[] }>(baseUrl, adminToken, "GET", "/v1/admin/tenants");
      const owner = again.tenants.find((entry) => entry.domains.some((value) => value.toLowerCase() === domain));
      if (owner) tenant = owner;
      else throw err;
    }
  }

  const key = await adminRequest<{ apiKey: { plaintext: string } }>(
    baseUrl,
    adminToken,
    "POST",
    `/v1/admin/tenants/${encodeURIComponent(tenant.id)}/keys`,
    { name: input.keyName?.trim() || "webmail", scopes: ["read", "admin"] }
  );

  return { apiKey: key.apiKey.plaintext, tenantId: tenant.id, domain };
}
