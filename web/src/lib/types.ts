/** Webmail — TypeScript types */

export interface Mailbox {
  baseUrl: string;
  apiKey: string;
  fromAddr: string;
}

/** Inbound message list item */
export interface MessageListItem {
  id: string;
  envelopeFrom: string;
  envelopeTo: string;
  recipientDomain: string;
  subject: string | null;
  fromAddr: string | null;
  fromName: string | null;
  receivedAt: string;
  sizeBytes: number;
  snippet: string | null;
  status: 'pending' | 'stored' | 'failed';
  unread: boolean;
  threadKey: string | null;
  createdAt: string;
}

/** One entry of a conversation (what arrived + what we sent). */
export interface ThreadItem {
  direction: 'in' | 'out';
  id: string;
  subject: string | null;
  from: string;
  to: string[];
  at: string;
  snippet: string | null;
  unread: boolean;
  status: string;
}

/** Full message detail */
export interface MessageDetail extends MessageListItem {
  messageIdHeader: string | null;
  inReplyTo: string | null;
  references: string | null;
  bodyText: string | null;
  hasHtml: boolean;
  readAt: string | null;
  to: Array<{ address: string; name: string | null }>;
  cc: Array<{ address: string; name: string | null }>;
  attachments: Attachment[];
  thread: ThreadItem[];
  error: string | null;
}

export interface Attachment {
  id: string;
  partIndex: number;
  filename: string;
  contentType: string;
  disposition: string | null;
  contentId: string | null;
  isInline: boolean;
  sizeBytes: number;
}

/** Outbound message list item */
export interface OutboundListItem {
  id: string;
  fromAddr: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  status: 'pending' | 'sent' | 'failed' | 'bounced';
  error: string | null;
  messageId: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

/** Outbound detail */
export interface OutboundDetail {
  id: string;
  fromAddr: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string | null;
  text: string | null;
  status: 'pending' | 'sent' | 'failed' | 'bounced';
  error: string | null;
  messageId: string | null;
  messageIdHeader: string | null;
  inReplyTo: string | null;
  threadKey: string | null;
  deliveredAt: string | null;
  createdAt: string;
  delivery: OutboundDelivery | null;
}

export interface OutboundDelivery {
  status: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
}

/** API list responses */
export interface ListResponse<T> {
  messages: T[];
  nextCursor: string | null;
}

export interface OutboundListResponse {
  messages: OutboundListItem[];
}

/** Compose input */
export interface ComposeInput {
  fromAddr: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
}

/** Reply input */
export interface ReplyInput {
  to?: string[];
  cc?: string[];
  bcc?: string[];
  /** Sending identity; defaults to the address that received the original. */
  fromAddr?: string;
  subject?: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  /** Adds the original's other recipients to Cc. */
  replyAll?: boolean;
}

/** Send response */
export interface SendResponse {
  accepted: boolean;
  outboundId: string;
  resendMessageId: string | null;
  error?: string;
  transient?: boolean;
}

/** Identity of the calling API key: the sender addresses it may use. */
export interface AccountIdentity {
  tenant: { id: string; name: string };
  /** Domains registered for the tenant — any local part is a valid sender. */
  domains: string[];
  key: { id: string; name: string | null; scopes: string[] };
}

/** API error */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

/** App page types */
export type Page = 'inbox' | 'read' | 'sent' | 'sent-detail' | 'compose' | 'settings' | 'admin';

/** Theme preference */
export type Theme = 'system' | 'light' | 'dark';

/** Message row for unified inbox */
export type UnifiedRow =
  | ({ direction: 'in' } & MessageListItem)
  | ({ direction: 'out' } & OutboundListItem);

/** Toast notification */
export interface Toast {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
  duration?: number;
}

/** Search/filter state */
export interface SearchFilters {
  query: string;
  from: string;
  to: string;
  subject: string;
}

/** Pagination state */
export interface PaginationState {
  cursor: string | null;
  hasMore: boolean;
  loading: boolean;
}

/** Keyboard shortcut */
export interface Shortcut {
  key: string;
  description: string;
  action: () => void;
  global?: boolean;
}