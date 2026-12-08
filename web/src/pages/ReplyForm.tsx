import { useEffect, useMemo, useState } from "react";
import { useApp } from "../App.js";
import { replyTo, describeSendError } from "../lib/api.js";
import { formatFullDate, splitAddresses, looksLikeEmail } from "../lib/format.js";
import { defaultSender, useSenderDomains } from "../lib/sender.js";
import { SenderPicker } from "../components/SenderPicker.js";
import type { MessageDetail } from "../lib/types.js";

export type ReplyMode = "reply" | "replyAll";

interface ReplyFormProps {
  message: MessageDetail;
  mode: ReplyMode;
  onClose?: () => void;
  onSent?: () => void;
}

/** Address of the mailbox that received the original message. */
function replyFromAddress(message: MessageDetail, fallback: string): string {
  if (fallback) return fallback;
  const at = message.envelopeTo.lastIndexOf("@");
  return at > 0 ? message.envelopeTo : "";
}

/** Everyone the original reached, minus our own mailbox. */
function replyAllCc(message: MessageDetail, ownAddress: string, to: string[]): string[] {
  const skip = new Set([ownAddress.toLowerCase(), ...to.map((value) => value.toLowerCase())]);
  const ownDomain = ownAddress.split("@")[1]?.toLowerCase();
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of [...message.to, ...message.cc]) {
    const address = entry.address.toLowerCase();
    if (!address || skip.has(address) || seen.has(address)) continue;
    const domain = address.split("@")[1];
    if (ownDomain && domain === ownDomain) continue;
    seen.add(address);
    result.push(address);
  }
  return result;
}

/** `> quoted` form of the message we are answering. */
function quoteOf(message: MessageDetail): string {
  const header = `On ${formatFullDate(message.receivedAt)}, ${
    message.fromName || message.fromAddr || message.envelopeFrom
  } wrote:`;
  const body = (message.bodyText ?? message.snippet ?? "").trim();
  const quoted = body
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
  return `\n\n${header}\n${quoted}`;
}

export function ReplyForm({ message, mode, onClose, onSent }: ReplyFormProps) {
  const { mailbox, toast } = useApp();
  const domains = useSenderDomains(mailbox);

  const ownAddress = useMemo(
    () => replyFromAddress(message, mailbox?.fromAddr ?? ""),
    [message, mailbox?.fromAddr]
  );
  const defaultTo = useMemo(() => {
    const sender = message.fromAddr || message.envelopeFrom;
    const match = sender.match(/<([^<>]+)>/);
    return (match?.[1] ?? sender).trim();
  }, [message]);

  const [fromAddr, setFromAddr] = useState(() => defaultSender(ownAddress, []));
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState(() => (mode === "replyAll" ? replyAllCc(message, ownAddress, [defaultTo]).join(", ") : ""));
  const [showCc, setShowCc] = useState(mode === "replyAll");
  const [subject, setSubject] = useState(
    /^\s*re\s*:/i.test(message.subject ?? "") ? message.subject ?? "" : `Re: ${message.subject ?? ""}`.trim()
  );
  const [body, setBody] = useState("");
  const [includeQuote, setIncludeQuote] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFromAddr((current) => defaultSender(current || ownAddress, domains));
  }, [domains, ownAddress]);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (sending) return;
    if (!mailbox) {
      toast({ type: "error", title: "Not connected", message: "Connect a mailbox in Settings first." });
      return;
    }

    const toList = splitAddresses(to);
    const ccList = splitAddresses(cc);
    if (toList.length === 0) {
      setError("Add at least one recipient.");
      return;
    }
    const invalid = [...toList, ...ccList].find((address) => !looksLikeEmail(address));
    if (invalid) {
      setError(`Invalid address: ${invalid}`);
      return;
    }
    if (!body.trim()) {
      setError("Write a reply first.");
      return;
    }
    if (!looksLikeEmail(fromAddr)) {
      setError("Pick a valid sender address.");
      return;
    }

    setSending(true);
    setError(null);
    try {
      const text = includeQuote ? `${body.trim()}${quoteOf(message)}` : body.trim();
      const res = await replyTo(mailbox, message.id, {
        to: toList,
        cc: ccList.length > 0 ? ccList : undefined,
        // Send as the identity picked in the card — a reply to a message that
        // arrived on a subdomain must not invent `me@subdomain`, and the user may
        // want a different local part or domain entirely.
        fromAddr,
        subject: subject.trim() || undefined,
        text,
        replyAll: mode === "replyAll",
      });

      if (res.accepted) {
        toast({ type: "success", title: "Reply sent", message: `Delivered to ${toList.join(", ")}.` });
        onSent?.();
        onClose?.();
      } else {
        const reason = describeSendError(res.error, res.error);
        setError(reason);
        toast({
          type: res.transient ? "warning" : "error",
          title: res.transient ? "Temporary failure" : "Reply failed",
          message: res.transient ? `${reason} It will be retried automatically.` : reason,
        });
      }
    } catch (e: unknown) {
      const err = e as { status?: number; code?: string; message?: string };
      const reason = describeSendError(err?.status === 403 ? "forbidden" : err?.code, err?.message);
      setError(reason);
      toast({ type: "error", title: "Reply failed", message: reason });
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submit();
    }
    if (event.key === "Escape" && onClose) {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <form className="reply-card" onSubmit={(event) => void submit(event)}>
      <div className="reply-card-header">
        <div className="reply-card-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 12h15M4 12l6-6M4 12l6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{mode === "replyAll" ? "Reply all" : "Reply"}</span>
          {fromAddr && <span className="reply-from-pill">from {fromAddr}</span>}
        </div>
        <div className="reply-card-header-actions">
          <button
            type="button"
            className="toggle-link"
            onClick={() => setIncludeQuote((value) => !value)}
            aria-pressed={includeQuote}
          >
            {includeQuote ? "Hide quote" : "Include quote"}
          </button>
          {onClose && (
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close reply form" title="Close">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="reply-fields">
        <div className="recipient-row">
          <label htmlFor="reply-sender-local" className="recipient-label">
            From
          </label>
          <SenderPicker
            domains={domains}
            value={fromAddr}
            onChange={setFromAddr}
            compact
            disabled={sending}
            idPrefix="reply-sender"
          />
        </div>

        <div className="recipient-row">
          <label htmlFor="reply-to" className="recipient-label">
            To
          </label>
          <input
            id="reply-to"
            type="text"
            className="field-input"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            className={`toggle-link${showCc ? " toggle-link--on" : ""}`}
            type="button"
            onClick={() => setShowCc((value) => !value)}
            aria-expanded={showCc}
          >
            Cc
          </button>
        </div>

        {showCc && (
          <div className="recipient-row">
            <label htmlFor="reply-cc" className="recipient-label">
              Cc
            </label>
            <input
              id="reply-cc"
              type="text"
              className="field-input"
              value={cc}
              onChange={(event) => setCc(event.target.value)}
              placeholder="cc@example.com"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}

        <div className="recipient-row">
          <label htmlFor="reply-subject" className="recipient-label">
            Subject
          </label>
          <input
            id="reply-subject"
            type="text"
            className="field-input"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </div>

        <textarea
          className="field-textarea reply-textarea"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Write your reply…"
          rows={8}
          disabled={sending}
          autoFocus
        />

        {includeQuote && (
          <details className="quote-block">
            <summary>
              <span>Quoted message</span>
              <span className="quote-block-hint">Attached below your reply</span>
            </summary>
            <pre>{quoteOf(message)}</pre>
          </details>
        )}
      </div>

      {error && (
        <div className="alert alert-error alert-inline" role="alert">
          <span>{error}</span>
        </div>
      )}

      <div className="reply-card-actions">
        <span className="reply-hint">
          <kbd className="mono">Ctrl</kbd>/<kbd className="mono">⌘</kbd> + <kbd className="mono">Enter</kbd> to send
        </span>
        <div className="button-group">
          {onClose && (
            <button type="button" className="button button-secondary button-small" onClick={onClose} disabled={sending}>
              Cancel
            </button>
          )}
          <button type="submit" className="button button-primary button-small" disabled={sending || !to.trim() || !body.trim()}>
            {sending && <span className="spinner" aria-hidden="true" />}
            {sending ? "Sending…" : "Send reply"}
          </button>
        </div>
      </div>
    </form>
  );
}
