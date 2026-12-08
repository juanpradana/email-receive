import { useEffect, useState } from "react";
import { useApp } from "../App.js";
import { getOutboundDetail, retryOutbound } from "../lib/api.js";
import type { OutboundDetail } from "../lib/types.js";
import { formatFullDate, formatAddressList, initials } from "../lib/format.js";
import { copyToClipboard } from "../lib/download.js";

export function SentDetail({ outboundId }: { outboundId: string }) {
  const { mailbox, closeReader, toast } = useApp();
  const [detail, setDetail] = useState<OutboundDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHtml, setShowHtml] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [retrying, setRetrying] = useState(false);

  async function handleRetry() {
    if (!mailbox || !detail) return;
    setRetrying(true);
    try {
      await retryOutbound(mailbox, detail.id);
      toast({ type: "success", title: "Queued again", message: "The message is back in the delivery queue." });
      setReloadTrigger((value) => value + 1);
    } catch (e: unknown) {
      toast({ type: "error", title: "Retry failed", message: e instanceof Error ? e.message : "Unexpected error" });
    } finally {
      setRetrying(false);
    }
  }

  useEffect(() => {
    if (!mailbox) return;
    let cancelled = false;

    async function load(m: NonNullable<typeof mailbox>) {
      try {
        setLoading(true);
        setError(null);
        const data = await getOutboundDetail(m, outboundId);
        if (!cancelled) setDetail(data);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load this message.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load(mailbox);
    return () => {
      cancelled = true;
    };
  }, [mailbox, outboundId, reloadTrigger]);

  async function copyMessageId() {
    if (!detail?.messageId) return;
    const ok = await copyToClipboard(detail.messageId);
    toast({
      type: ok ? "success" : "error",
      title: ok ? "Copied" : "Copy failed",
      message: ok ? "Message-ID copied to the clipboard." : "Clipboard is not available.",
    });
  }

  async function copyRecipients() {
    if (!detail) return;
    const all = [...detail.to, ...detail.cc, ...detail.bcc].join(", ");
    const ok = await copyToClipboard(all);
    toast({
      type: ok ? "success" : "error",
      title: ok ? "Copied" : "Copy failed",
      message: ok ? "All recipients copied." : "Clipboard is not available.",
    });
  }

  async function copyJson() {
    if (!detail) return;
    const ok = await copyToClipboard(JSON.stringify(detail, null, 2));
    toast({
      type: ok ? "success" : "error",
      title: ok ? "Copied" : "Copy failed",
      message: ok ? "Full detail JSON copied." : "Clipboard is not available.",
    });
  }

  if (loading) {
    return (
      <section className="reader-pane" aria-label="Loading sent message" aria-busy="true">
        <div className="detail-skeleton">
          <span className="skeleton skeleton-line short" />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line long" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="reader-pane" aria-label="Could not load sent message">
        <div className="empty-state">
          <h3>Could not load this message</h3>
          <p>{error}</p>
          <button className="button button-primary" type="button" onClick={() => setReloadTrigger((n) => n + 1)}>
            Try again
          </button>
        </div>
      </section>
    );
  }

  if (!detail) {
    return (
      <section className="reader-pane" aria-label="Sent message not found">
        <div className="empty-state">
          <h3>Message not found</h3>
        </div>
      </section>
    );
  }

  return (
    <section className="reader-pane" aria-labelledby="detail-subject">
      <header className="detail-header">
        <div className="detail-header-bar">
          <button className="back-button" type="button" onClick={closeReader} aria-label="Back to sent">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M19 12H5M5 12l6-6M5 12l6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Sent</span>
          </button>

          <div className="detail-actions">
            <button className="button button-secondary button-small" type="button" onClick={copyRecipients} aria-label="Copy all recipients" title="Copy all recipients">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M15 17l5-5-5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Copy recipients</span>
            </button>
            <button className="button button-secondary button-small" type="button" onClick={copyJson} aria-label="Copy full detail as JSON" title="Copy full detail as JSON">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                <polyline points="16 18 22 12 16 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Copy JSON</span>
            </button>
            {detail.html && (
              <button
                className="button button-secondary button-small"
                type="button"
                onClick={() => setShowHtml(!showHtml)}
                aria-label={showHtml ? "Hide HTML preview" : "Show HTML preview"}
                title={showHtml ? "Hide HTML preview" : "Show HTML preview"}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M16 18l6-6-6-6M8 6l-6 6 6 6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{showHtml ? "Hide HTML" : "Show HTML"}</span>
              </button>
            )}
            <button
              className="button button-secondary button-small"
              type="button"
              onClick={() => setShowRaw(!showRaw)}
              aria-label={showRaw ? "Hide raw JSON" : "View raw JSON"}
              title={showRaw ? "Hide raw JSON" : "View raw JSON"}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 4c-2 0-2 2-4 2s-2-2-2-2M9 20c-2 0-2-2-4-2s-2 2-2 2M15 4c2 0 2 2 4 2s2-2 2-2M15 20c2 0 2-2 4-2s2 2 2 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>{showRaw ? "Hide raw" : "View raw"}</span>
            </button>
          </div>
        </div>

        <div className="detail-meta">
          <span className="sender-avatar" aria-hidden="true">
            {initials(detail.fromAddr)}
          </span>

          <div className="detail-identity">
            <h1 id="detail-subject" className="detail-subject">
              {detail.subject || "(no subject)"}
            </h1>
            <div className="detail-from">
              <span className="sender-name">Sent from</span>
              <span className="sender-address mono">{detail.fromAddr}</span>
              <span className="detail-dot" aria-hidden="true" />
              <time className="detail-time" dateTime={detail.createdAt}>
                {formatFullDate(detail.createdAt)}
              </time>
            </div>
          </div>

          <div className="detail-chips">
            <span className={`status-pill status-pill--${detail.status}`}>{detail.status}</span>
            {detail.status !== "sent" && (
              <button className="button button-secondary button-small" type="button" onClick={() => void handleRetry()} disabled={retrying}>
                {retrying && <span className="spinner" aria-hidden="true" />}
                {retrying ? "Retrying…" : "Retry sending"}
              </button>
            )}
            {detail.messageId && (
              <button className="copy-button" type="button" onClick={copyMessageId} aria-label="Copy Message-ID" title="Copy Message-ID">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.6" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Copy ID</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="detail-section">
        <h2 className="section-title">Headers</h2>
        <dl className="header-grid">
          <dt>To</dt>
          <dd>{formatAddressList(detail.to.map((a) => ({ address: a, name: null })))}</dd>
          {detail.cc.length > 0 && (
            <>
              <dt>Cc</dt>
              <dd>{formatAddressList(detail.cc.map((a) => ({ address: a, name: null })))}</dd>
            </>
          )}
          {detail.bcc.length > 0 && (
            <>
              <dt>Bcc</dt>
              <dd>{formatAddressList(detail.bcc.map((a) => ({ address: a, name: null })))}</dd>
            </>
          )}
          {detail.deliveredAt && (
            <>
              <dt>Delivered</dt>
              <dd>{formatFullDate(detail.deliveredAt)}</dd>
            </>
          )}
          {detail.messageId && (
            <>
              <dt>Message-ID</dt>
              <dd className="mono header-message-id">{detail.messageId}</dd>
            </>
          )}
        </dl>
      </div>

      {detail.delivery && (
        <div className="detail-section">
          <h2 className="section-title">Delivery</h2>
          <dl className="header-grid">
            <dt>Status</dt>
            <dd>{detail.delivery.status}</dd>
            <dt>Attempts</dt>
            <dd>{detail.delivery.attempts}</dd>
            {detail.delivery.lastError && (
              <>
                <dt>Last error</dt>
                <dd className="text-danger">{detail.delivery.lastError}</dd>
              </>
            )}
            {detail.delivery.nextAttemptAt && (
              <>
                <dt>Next attempt</dt>
                <dd>{formatFullDate(detail.delivery.nextAttemptAt)}</dd>
              </>
            )}
          </dl>
        </div>
      )}

      <div className="detail-section">
        <h2 className="section-title">Body (text/plain)</h2>
        <pre className="detail-body">{detail.text ?? "(no text content)"}</pre>
      </div>

      {detail.html && showHtml && (
        <div className="detail-section">
          <h2 className="section-title">Body (HTML)</h2>
          <p className="detail-note">Rendered in a sandboxed iframe — no scripts, no external resources.</p>
          <iframe className="html-frame" sandbox="allow-same-origin" srcDoc={detail.html} title="HTML message preview" />
        </div>
      )}

      {showRaw && (
        <div className="detail-section">
          <h2 className="section-title">Raw JSON</h2>
          <pre className="detail-body mono">{JSON.stringify(detail, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
