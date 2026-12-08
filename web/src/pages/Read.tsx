import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../App.js";
import { getMessage, deleteMessage, fetchMessageHtml, markMessageRead, markThreadRead } from "../lib/api.js";
import type { MessageDetail, ThreadItem } from "../lib/types.js";
import { formatFullDate, formatRelative, formatBytes, formatAddressList, initials } from "../lib/format.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { downloadAttachment, downloadRawMessage, copyToClipboard } from "../lib/download.js";
import { ReplyForm, type ReplyMode } from "./ReplyForm.js";

type BodyView = "html" | "text";

export function Read({ messageId }: { messageId: string }) {
  const { mailbox, closeReader, toast, openMessage, openOutbound, setUnreadCount } = useApp();
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [replyMode, setReplyMode] = useState<ReplyMode | null>(null);
  const [reloadTrigger, setReloadTrigger] = useState(0);

  const [bodyView, setBodyView] = useState<BodyView>("html");
  const [htmlUrl, setHtmlUrl] = useState<string | null>(null);
  const [htmlLoading, setHtmlLoading] = useState(false);
  const [htmlError, setHtmlError] = useState<string | null>(null);
  const [showRemoteImages, setShowRemoteImages] = useState(false);

  useEffect(() => {
    if (!mailbox) return;
    let cancelled = false;

    async function load(m: NonNullable<typeof mailbox>) {
      try {
        setLoading(true);
        setError(null);
        const data = await getMessage(m, messageId);
        if (cancelled) return;
        setDetail(data);
        setReplyMode(null);
        setShowRemoteImages(false);
        setBodyView(data.hasHtml ? "html" : "text");

        // Opening a message marks it (and its conversation) as read.
        if (data.unread) {
          markMessageRead(m, data.id)
            .then((res) => setUnreadCount(res.unreadCount))
            .catch(() => undefined);
          if (data.threadKey) {
            markThreadRead(m, data.threadKey)
              .then((res) => setUnreadCount(res.unreadCount))
              .catch(() => undefined);
          }
        }
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Tidak dapat memuat pesan.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load(mailbox);
    return () => {
      cancelled = true;
    };
  }, [mailbox, messageId, reloadTrigger, setUnreadCount]);

  /* Render the sanitized HTML body into a blob URL the iframe can load. */
  useEffect(() => {
    if (!mailbox || !detail?.hasHtml || bodyView !== "html") {
      setHtmlUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;

    setHtmlLoading(true);
    setHtmlError(null);
    fetchMessageHtml(mailbox, detail.id, showRemoteImages)
      .then((html) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        setHtmlUrl(objectUrl);
      })
      .catch((e: unknown) => {
        if (!cancelled) setHtmlError(e instanceof Error ? e.message : "Gagal memuat HTML.");
      })
      .finally(() => {
        if (!cancelled) setHtmlLoading(false);
      });

    return () => {
      cancelled = true;
      setHtmlUrl(null);
      if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl!), 500);
    };
  }, [mailbox, detail?.id, detail?.hasHtml, bodyView, showRemoteImages]);

  const thread = useMemo<ThreadItem[]>(() => detail?.thread ?? [], [detail]);

  async function handleDelete() {
    if (!mailbox) return;
    setDeleting(true);
    try {
      await deleteMessage(mailbox, messageId);
      toast({ type: "success", title: "Pesan dihapus", message: "Pesan dihapus dari mailbox." });
      closeReader();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Gagal menghapus. Butuh API key scope admin.";
      toast({ type: "error", title: "Gagal menghapus", message: msg });
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  }

  async function copyMessageId() {
    if (!detail?.messageIdHeader) return;
    const ok = await copyToClipboard(detail.messageIdHeader);
    toast({
      type: ok ? "success" : "error",
      title: ok ? "Tersalin" : "Gagal menyalin",
      message: ok ? "Message-ID disalin" : "Clipboard tidak tersedia.",
    });
  }

  async function handleDownloadRaw() {
    if (!mailbox || !detail) return;
    try {
      await downloadRawMessage(mailbox, detail.id, `${detail.id}.eml`);
      toast({ type: "success", title: "Terunduh", message: "Pesan mentah disimpan sebagai .eml" });
    } catch (e) {
      toast({ type: "error", title: "Gagal mengunduh", message: e instanceof Error ? e.message : "Error" });
    }
  }

  async function handleDownloadAttachment(attachment: MessageDetail["attachments"][0]) {
    if (!mailbox || !detail) return;
    try {
      await downloadAttachment(mailbox, detail.id, attachment.id, attachment.filename);
      toast({ type: "success", title: "Terunduh", message: attachment.filename });
    } catch (e) {
      toast({ type: "error", title: "Gagal mengunduh", message: e instanceof Error ? e.message : "Error" });
    }
  }

  const handleSent = useCallback(() => setReloadTrigger((value) => value + 1), []);

  if (loading) {
    return (
      <section className="reader-pane" aria-label="Memuat pesan" aria-busy="true">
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
      <section className="reader-pane" aria-label="Gagal memuat pesan">
        <div className="empty-state">
          <h3>Gagal memuat</h3>
          <p>{error}</p>
          <button className="button button-primary" type="button" onClick={() => setReloadTrigger((n) => n + 1)}>
            Coba lagi
          </button>
        </div>
      </section>
    );
  }

  if (!detail) {
    return (
      <section className="reader-pane" aria-label="Pesan tidak ditemukan">
        <div className="empty-state">
          <h3>Pesan tidak ditemukan</h3>
        </div>
      </section>
    );
  }

  const senderLine = detail.fromName || detail.fromAddr || detail.envelopeFrom || "Pengirim tidak dikenal";

  return (
    <section className="reader-pane" aria-labelledby="detail-subject">
      <ConfirmDialog
        open={deleteOpen}
        title="Hapus pesan ini?"
        message="Tindakan ini permanen dan membutuhkan API key dengan scope admin."
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteOpen(false)}
        busy={deleting}
      />

      <header className="detail-header">
        <div className="detail-header-bar">
          <button className="back-button" type="button" onClick={closeReader} aria-label="Kembali ke inbox">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M19 12H5M5 12l6-6M5 12l6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Inbox</span>
          </button>

          <div className="detail-actions">
            <button
              className={`button button-small ${replyMode === "reply" ? "button-primary" : "button-secondary"}`}
              type="button"
              onClick={() => setReplyMode((mode) => (mode === "reply" ? null : "reply"))}
              aria-expanded={replyMode === "reply"}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 17H7a4 4 0 0 1 0-8h10a4 4 0 0 1 0 8h-2M9 17l3-3M9 17l3 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Balas</span>
            </button>
            <button
              className={`button button-small ${replyMode === "replyAll" ? "button-primary" : "button-secondary"}`}
              type="button"
              onClick={() => setReplyMode((mode) => (mode === "replyAll" ? null : "replyAll"))}
              aria-expanded={replyMode === "replyAll"}
              title="Balas ke semua penerima asli"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M7 17H5a4 4 0 0 1 0-8h8M7 17l3-3M7 17l3 3M17 7h2a4 4 0 0 1 0 8h-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Balas semua</span>
            </button>
            <button className="button button-secondary button-small" type="button" onClick={handleDownloadRaw} title="Unduh file .eml asli">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>.eml</span>
            </button>
            <button className="button button-small button-ghost-danger" type="button" onClick={() => setDeleteOpen(true)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Hapus</span>
            </button>
          </div>
        </div>

        <div className="detail-meta">
          <span className="sender-avatar" aria-hidden="true">
            {initials(detail.fromName || detail.fromAddr)}
          </span>

          <div className="detail-identity">
            <h1 id="detail-subject" className="detail-subject">
              {detail.subject || "(tanpa subjek)"}
            </h1>
            <div className="detail-from">
              <span className="sender-name">{senderLine}</span>
              {detail.fromName && detail.fromAddr && <span className="sender-address mono">{detail.fromAddr}</span>}
              <span className="detail-dot" aria-hidden="true" />
              <time className="detail-time" dateTime={detail.receivedAt}>
                {formatFullDate(detail.receivedAt)}
              </time>
            </div>
            {detail.to.length > 0 && (
              <div className="detail-to">ke {formatAddressList(detail.to)}</div>
            )}
          </div>

          <div className="detail-chips">
            <span className={`status-pill status-${detail.status}`}>{detail.status}</span>
            {detail.messageIdHeader && (
              <button className="copy-button" type="button" onClick={copyMessageId} aria-label="Salin Message-ID" title="Salin Message-ID">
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

      {replyMode && (
        <div className="detail-reply-section">
          <ReplyForm
            message={detail}
            mode={replyMode}
            onClose={() => setReplyMode(null)}
            onSent={handleSent}
          />
        </div>
      )}

      <div className="detail-section">
        <div className="body-toolbar">
          <h2 className="section-title">Isi pesan</h2>
          <div className="body-toolbar-actions">
            {detail.hasHtml && (
              <div className="segmented-control" role="group" aria-label="Tampilan isi">
                <button
                  type="button"
                  className={`segment-btn${bodyView === "html" ? " active" : ""}`}
                  aria-pressed={bodyView === "html"}
                  onClick={() => setBodyView("html")}
                >
                  HTML
                </button>
                <button
                  type="button"
                  className={`segment-btn${bodyView === "text" ? " active" : ""}`}
                  aria-pressed={bodyView === "text"}
                  onClick={() => setBodyView("text")}
                >
                  Teks
                </button>
              </div>
            )}
            {detail.hasHtml && bodyView === "html" && (
              <button
                type="button"
                className={`toggle-link${showRemoteImages ? " toggle-link--on" : ""}`}
                onClick={() => setShowRemoteImages((value) => !value)}
                aria-pressed={showRemoteImages}
              >
                {showRemoteImages ? "Blokir gambar remote" : "Tampilkan gambar remote"}
              </button>
            )}
          </div>
        </div>

        {bodyView === "text" || !detail.hasHtml ? (
          <pre className="detail-body">{detail.bodyText ?? "(tidak ada isi teks)"}</pre>
        ) : htmlError ? (
          <div className="alert alert-warning" role="alert">
            <span>{htmlError}</span>
          </div>
        ) : htmlLoading || !htmlUrl ? (
          <div className="html-frame-placeholder">
            <span className="spinner" aria-hidden="true" /> Memuat isi HTML…
          </div>
        ) : (
          <>
            <iframe
              className="html-frame"
              title="Isi pesan HTML"
              sandbox="allow-same-origin allow-popups"
              referrerPolicy="no-referrer"
              src={htmlUrl}
            />
            {!showRemoteImages && (
              <p className="detail-note">
                Script diblokir. Gambar dari server luar disembunyikan agar pelacak tidak aktif —
                klik “Tampilkan gambar remote” bila kamu percaya pengirimnya.
              </p>
            )}
          </>
        )}
      </div>

      {thread.length > 1 && (
        <div className="detail-section">
          <h2 className="section-title">Percakapan ({thread.length})</h2>
          <ol className="thread-list" role="list">
            {thread.map((item) => {
              const current = item.direction === "in" && item.id === detail.id;
              return (
                <li key={`${item.direction}-${item.id}`}>
                  <button
                    type="button"
                    className={`thread-item${current ? " is-current" : ""}${item.unread ? " is-unread" : ""}`}
                    onClick={() => {
                      if (current) return;
                      if (item.direction === "in") openMessage(item.id);
                      else openOutbound(item.id);
                    }}
                    aria-current={current ? "true" : undefined}
                  >
                    <span className={`thread-dot ${item.direction}`} aria-hidden="true" />
                    <span className="thread-copy">
                      <span className="thread-topline">
                        <span className="thread-who">
                          {item.direction === "in" ? item.from : `Anda → ${item.to.join(", ")}`}
                        </span>
                        <time className="thread-time" dateTime={item.at}>
                          {formatRelative(item.at)}
                        </time>
                      </span>
                      <span className="thread-snippet">{item.snippet || item.subject || "(tanpa isi)"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {detail.attachments.length > 0 && (
        <div className="detail-section">
          <h2 className="section-title">Lampiran ({detail.attachments.length})</h2>
          <ul className="attachment-list" role="list">
            {detail.attachments.map((att) => (
              <li key={att.id} className="attachment-item" role="listitem">
                <span className="attachment-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2Z" stroke="currentColor" strokeWidth="1.5" />
                    <path d="M14 2v6h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </span>
                <span className="attachment-info">
                  <span className="attachment-name">{att.filename || "(tanpa nama)"}</span>
                  <span className="attachment-meta mono">
                    {att.contentType} · {formatBytes(att.sizeBytes)}
                  </span>
                </span>
                <button className="button button-secondary button-small" type="button" onClick={() => handleDownloadAttachment(att)}>
                  Unduh
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="detail-section header-details">
        <summary className="section-title">Header lengkap</summary>
        <dl className="header-grid">
          {detail.envelopeFrom && detail.envelopeFrom !== detail.fromAddr && (
            <>
              <dt>Envelope From</dt>
              <dd className="mono">{detail.envelopeFrom}</dd>
            </>
          )}
          {detail.envelopeTo && detail.to.length > 0 && detail.envelopeTo !== detail.to[0]?.address && (
            <>
              <dt>Envelope To</dt>
              <dd className="mono">{detail.envelopeTo}</dd>
            </>
          )}
          <dt>To</dt>
          <dd>{formatAddressList(detail.to)}</dd>
          {detail.cc.length > 0 && (
            <>
              <dt>Cc</dt>
              <dd>{formatAddressList(detail.cc)}</dd>
            </>
          )}
          {detail.messageIdHeader && (
            <>
              <dt>Message-ID</dt>
              <dd className="mono header-message-id">{detail.messageIdHeader}</dd>
            </>
          )}
          {detail.inReplyTo && (
            <>
              <dt>In-Reply-To</dt>
              <dd className="mono header-message-id">{detail.inReplyTo}</dd>
            </>
          )}
          <dt>Ukuran</dt>
          <dd>{formatBytes(detail.sizeBytes)}</dd>
        </dl>
      </details>

      {detail.error && (
        <div className="detail-section alert alert-warning">
          <h2 className="section-title">Catatan proses</h2>
          <pre className="detail-body">{detail.error}</pre>
        </div>
      )}
    </section>
  );
}
