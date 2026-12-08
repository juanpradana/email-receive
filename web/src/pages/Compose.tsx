import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../App.js";
import { sendMessage, describeSendError } from "../lib/api.js";
import type { ComposeInput } from "../lib/types.js";
import { defaultSender, useSenderDomains } from "../lib/sender.js";
import { splitAddresses, looksLikeEmail } from "../lib/format.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { SenderPicker } from "../components/SenderPicker.js";

export function Compose() {
  const { mailbox, toast, setPage } = useApp();
  const domains = useSenderDomains(mailbox);
  const [fromAddr, setFromAddr] = useState(() => defaultSender(mailbox?.fromAddr ?? "", []));
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [html, setHtml] = useState("");
  const [showHtml, setShowHtml] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);

  const toRef = useRef<HTMLInputElement>(null);

  const hasContent = Boolean(to.trim() || cc.trim() || bcc.trim() || subject.trim() || text.trim() || html.trim());

  useEffect(() => {
    toRef.current?.focus();
  }, []);

  // Adopt the configured identity (or the first allowed domain) once the domain
  // list arrives, unless the user already picked something.
  useEffect(() => {
    if (domains.length === 0) return;
    setFromAddr((current) => defaultSender(current.trim() ? current : mailbox?.fromAddr ?? "", domains));
  }, [domains, mailbox?.fromAddr]);

  const senderDomain = fromAddr.split("@").pop()?.toLowerCase() ?? "";
  const senderInvalid = Boolean(senderDomain) && domains.length > 0 && !domains.includes(senderDomain);

  function clearForm() {
    setTo("");
    setCc("");
    setBcc("");
    setSubject("");
    setText("");
    setHtml("");
    setSendError(null);
    setShowCc(false);
    setShowBcc(false);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    if (!mailbox) {
      toast({ type: "error", title: "Not connected", message: "Connect a mailbox in Settings first." });
      return;
    }
    if (!looksLikeEmail(fromAddr)) {
      toast({ type: "error", title: "Sender address missing", message: "Enter a name and pick a sending domain." });
      return;
    }
    if (senderInvalid) {
      toast({
        type: "error",
        title: "Domain not registered",
        message: `${senderDomain} is not registered for this account. Choose ${domains.join(" or ")}.`,
      });
      return;
    }
    const toList = splitAddresses(to);
    if (!toList.length) {
      toast({ type: "error", title: "Recipient required", message: "Add at least one address in the To field." });
      toRef.current?.focus();
      return;
    }
    const invalid = [...toList, ...splitAddresses(cc), ...splitAddresses(bcc)].find((address) => !looksLikeEmail(address));
    if (invalid) {
      toast({ type: "error", title: "Invalid address", message: invalid });
      return;
    }
    if (!text.trim() && !html.trim()) {
      toast({ type: "error", title: "Message is empty", message: "Write a plain-text or HTML body." });
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      const payload: ComposeInput = {
        fromAddr: fromAddr.trim(),
        to: toList,
        cc: splitAddresses(cc),
        bcc: splitAddresses(bcc),
        subject: subject.trim(),
        text: text.trim() || undefined,
        html: html.trim() || undefined,
      };
      const res = await sendMessage(mailbox, payload);
      if (res.accepted) {
        toast({ type: "success", title: "Message sent", message: `Delivered to ${payload.to.length} recipient(s).` });
        clearForm();
        setPage("sent");
      } else {
        const msg = describeSendError(res.error, res.error);
        setSendError(msg);
        toast({ type: "error", title: "Could not send", message: msg });
      }
    } catch (e: unknown) {
      const err = e as { code?: string; message?: string };
      const msg = describeSendError(err?.code, err?.message);
      setSendError(msg);
      toast({ type: "error", title: "Could not send", message: msg });
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSubmit(event as unknown as React.FormEvent);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (hasContent) setDiscardOpen(true);
      else setPage("inbox");
    }
  }

  function requestClose() {
    if (hasContent) setDiscardOpen(true);
    else setPage("inbox");
  }

  const recipientCount = splitAddresses(to).length;

  return (
    <form className="compose-page" onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <ConfirmDialog
        open={discardOpen}
        title="Discard this draft?"
        message="You have unsent changes. Leave anyway?"
        confirmLabel="Discard"
        danger
        onConfirm={() => {
          clearForm();
          setDiscardOpen(false);
          setPage("inbox");
        }}
        onCancel={() => setDiscardOpen(false)}
      />

      <header className="compose-header">
        <button className="icon-button" type="button" onClick={requestClose} aria-label="Close composer">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m14 6-6 6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <h2 className="compose-title">New message</h2>
        <div className="compose-header-actions">
          <button className="button button-secondary" type="button" onClick={requestClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={sending || !to.trim()}>
            {sending && <span className="spinner" aria-hidden="true" />}
            {sending ? "Sending…" : recipientCount > 1 ? `Send to ${recipientCount}` : "Send"}
          </button>
        </div>
      </header>

      {sendError && (
        <div className="alert alert-error" role="alert">
          <span>{sendError}</span>
        </div>
      )}

      <div className="compose-fields">
        <div className="field-group">
          <label className="field-label" htmlFor="sender-local">
            From
          </label>
          <SenderPicker domains={domains} value={fromAddr} onChange={setFromAddr} idPrefix="sender" />
          <p className="field-hint">
            Any local part on a registered domain works
            {domains.length > 0 ? ` (${domains.join(", ")})` : ""}. Replies use the same address unless you change it.
          </p>
        </div>

        <div className="field-group">
          <div className="recipient-row">
            <label htmlFor="to" className="recipient-label">
              To <span className="required" aria-hidden="true">*</span>
            </label>
            <input
              id="to"
              ref={toRef}
              type="text"
              className="field-input"
              placeholder="someone@example.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              autoComplete="email"
              aria-describedby="to-hint"
              required
            />
            <button
              className={`toggle-link${showCc ? " toggle-link--on" : ""}`}
              type="button"
              onClick={() => setShowCc((v) => !v)}
              aria-expanded={showCc}
              aria-controls="cc-field"
            >
              Cc
            </button>
            <button
              className={`toggle-link${showBcc ? " toggle-link--on" : ""}`}
              type="button"
              onClick={() => setShowBcc((v) => !v)}
              aria-expanded={showBcc}
              aria-controls="bcc-field"
            >
              Bcc
            </button>
          </div>
          <p id="to-hint" className="field-hint">
            Separate multiple addresses with a comma.
          </p>
        </div>

        {showCc && (
          <div className="field-group" id="cc-field">
            <div className="recipient-row">
              <label htmlFor="cc" className="recipient-label">
                Cc
              </label>
              <input
                id="cc"
                type="text"
                className="field-input"
                placeholder="cc@example.com"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                autoComplete="email"
              />
            </div>
          </div>
        )}

        {showBcc && (
          <div className="field-group" id="bcc-field">
            <div className="recipient-row">
              <label htmlFor="bcc" className="recipient-label">
                Bcc
              </label>
              <input
                id="bcc"
                type="text"
                className="field-input"
                placeholder="bcc@example.com"
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                autoComplete="email"
              />
            </div>
          </div>
        )}

        <div className="field-group">
          <label htmlFor="subject" className="field-label">
            Subject
          </label>
          <input
            id="subject"
            type="text"
            className="field-input"
            placeholder="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label htmlFor="body" className="field-label">
            Message
          </label>
          <textarea
            id="body"
            className="field-textarea"
            placeholder="Write your message…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
          />
          <button
            className={`toggle-link${showHtml ? " toggle-link--on" : ""}`}
            type="button"
            onClick={() => setShowHtml((value) => !value)}
            aria-expanded={showHtml}
            aria-controls="html-body"
          >
            {showHtml ? "Hide HTML part" : "Add an HTML part (optional)"}
          </button>
        </div>

        {showHtml && (
          <div className="field-group">
            <label htmlFor="html-body" className="field-label">
              HTML
            </label>
            <textarea
              id="html-body"
              className="field-textarea"
              placeholder="<p>HTML body…</p>"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={8}
            />
            <p className="field-hint">When present, mail clients render this instead of the plain-text body.</p>
          </div>
        )}
      </div>
    </form>
  );
}
