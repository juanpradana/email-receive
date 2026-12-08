import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../App.js";
import { sendMessage, describeSendError } from "../lib/api.js";
import type { ComposeInput } from "../lib/types.js";
import { defaultSender, useSenderDomains } from "../lib/sender.js";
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

  const hasContent = Boolean(
    to.trim() || cc.trim() || bcc.trim() || subject.trim() || text.trim() || html.trim()
  );

  useEffect(() => {
    toRef.current?.focus();
  }, []);

  // Adopt the configured identity (or the first allowed domain) once the
  // domain list arrives, unless the user already picked something.
  useEffect(() => {
    if (domains.length === 0) return;
    setFromAddr((current) => (current.trim() ? defaultSender(current, domains) : defaultSender(mailbox?.fromAddr ?? "", domains)));
  }, [domains, mailbox?.fromAddr]);

  const senderInvalid = useMemo(() => {
    if (!fromAddr.trim() || !fromAddr.includes("@")) return false;
    const domain = fromAddr.split("@").pop()?.toLowerCase() ?? "";
    return domains.length > 0 && !domains.includes(domain);
  }, [fromAddr, domains]);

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

  function parseAddresses(raw: string): string[] {
    return raw
      .split(/[,;\n]/)
      .map((value) => value.trim())
      .filter(Boolean);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    if (!mailbox) {
      toast({ type: "error", title: "Belum terhubung", message: "Hubungkan mailbox dulu di Settings." });
      return;
    }
    if (!fromAddr.trim() || !fromAddr.includes("@")) {
      toast({
        type: "error",
        title: "Alamat pengirim kosong",
        message: "Isi nama dan pilih domain pengirim (mis. nyak@farzani.shop).",
      });
      return;
    }
    if (senderInvalid) {
      toast({
        type: "error",
        title: "Domain pengirim tidak terdaftar",
        message: `Domain ${fromAddr.split("@").pop()} belum terdaftar untuk akun ini. Pilih ${domains.join(" atau ")}.`,
      });
      return;
    }
    const toList = parseAddresses(to);
    if (!toList.length) {
      toast({ type: "error", title: "Penerima wajib diisi", message: "Minimal satu alamat di kolom Ke." });
      toRef.current?.focus();
      return;
    }
    if (!text.trim() && !html.trim()) {
      toast({ type: "error", title: "Isi pesan kosong", message: "Tulis isi pesan teks atau HTML." });
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      const payload: ComposeInput = {
        fromAddr: fromAddr.trim(),
        to: toList,
        cc: parseAddresses(cc),
        bcc: parseAddresses(bcc),
        subject: subject.trim(),
        text: text.trim() || undefined,
        html: html.trim() || undefined,
      };
      const res = await sendMessage(mailbox, payload);
      if (res.accepted) {
        toast({
          type: "success",
          title: "Pesan terkirim",
          message: `Dikirim ke ${payload.to.length} penerima.`,
        });
        clearForm();
        setPage("sent");
      } else {
        const msg = describeSendError(res.error, res.error);
        setSendError(msg);
        toast({ type: "error", title: "Gagal mengirim", message: msg });
      }
    } catch (e: unknown) {
      const err = e as { code?: string; message?: string };
      const msg = describeSendError(err?.code, err?.message);
      setSendError(msg);
      toast({ type: "error", title: "Gagal mengirim", message: msg });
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

  return (
    <form className="compose-page" onSubmit={handleSubmit} onKeyDown={handleKeyDown} noValidate>
      <ConfirmDialog
        open={discardOpen}
        title="Buang draft?"
        message="Ada perubahan yang belum dikirim. Yakin mau keluar?"
        confirmLabel="Buang"
        onConfirm={() => {
          clearForm();
          setDiscardOpen(false);
          setPage("inbox");
        }}
        onCancel={() => setDiscardOpen(false)}
      />

      <header className="compose-header">
        <button className="icon-button" type="button" onClick={requestClose} aria-label="Tutup penulisan">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m14 6-6 6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="compose-title">
          <h2>Pesan baru</h2>
        </div>
        <div className="compose-header-actions">
          <button className="button button-secondary" type="button" onClick={requestClose}>
            Batal
          </button>
          <button className="button button-primary" type="submit" disabled={sending || !to.trim()}>
            {sending && <span className="spinner" aria-hidden="true" />}
            {sending ? "Mengirim…" : "Kirim"}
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
          <label htmlFor="sender-local" className="field-label">
            Dari
          </label>
          <SenderPicker domains={domains} value={fromAddr} onChange={setFromAddr} idPrefix="sender" />
          <p className="field-hint">
            Bebas memilih nama apa pun pada domain yang terdaftar
            {domains.length > 0 ? ` (${domains.join(", ")})` : ""}. Alamat ini juga dipakai untuk balasan.
          </p>
        </div>

        <div className="field-group">
          <div className="recipient-row">
            <label htmlFor="to" className="recipient-label">
              Ke <span className="required" aria-hidden="true">*</span>
            </label>
            <input
              id="to"
              ref={toRef}
              type="text"
              className="field-input"
              placeholder="penerima@example.com"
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
            Pisahkan beberapa alamat dengan koma.
          </p>
        </div>

        {showCc && (
          <div className="field-group" id="cc-field">
            <div className="recipient-row">
              <label htmlFor="cc" className="recipient-label">Cc</label>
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
              <label htmlFor="bcc" className="recipient-label">Bcc</label>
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
          <label htmlFor="subject" className="field-label">Subjek</label>
          <input
            id="subject"
            type="text"
            className="field-input"
            placeholder="Subjek"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label htmlFor="body" className="field-label">Isi pesan</label>
          <textarea
            id="body"
            className="field-textarea"
            placeholder="Tulis pesanmu…"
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
            {showHtml ? "Sembunyikan HTML" : "Tambah versi HTML (opsional)"}
          </button>
        </div>

        {showHtml && (
          <div className="field-group">
            <label htmlFor="html-body" className="field-label">HTML (opsional)</label>
            <textarea
              id="html-body"
              className="field-textarea"
              placeholder="<p>Isi HTML…</p>"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={8}
            />
            <p className="field-hint">Kalau diisi, ini yang dipakai klien email sebagai tampilan utama.</p>
          </div>
        )}
      </div>
    </form>
  );
}
