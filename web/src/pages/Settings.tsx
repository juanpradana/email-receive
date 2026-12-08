import { useState } from "react";
import { useApp } from "../App.js";
import { adminSetupMailbox, checkServerHealth } from "../lib/api.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";

interface SettingsProps {
  onSubmit?: (page: "inbox") => void;
}

/**
 * Settings & Connection view.
 * The API key is stored only in the browser's localStorage and sent only
 * as `Authorization: Bearer <key>` to the configured API base URL.
 */
export function Settings({ onSubmit }: SettingsProps) {
  const { mailbox, setMailbox, setPage, toast, theme, setTheme } = useApp();
  const [baseUrl, setBaseUrl] = useState(mailbox?.baseUrl ?? (typeof window !== "undefined" ? window.location.origin : ""));
  const [apiKey, setApiKey] = useState(mailbox?.apiKey ?? "");
  const [fromAddr, setFromAddr] = useState(mailbox?.fromAddr ?? "");
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<"ok" | "fail" | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  /* First-run onboarding (admin bootstrap token → tenant + domain + key). */
  const [showAdminSetup, setShowAdminSetup] = useState(false);
  const [adminToken, setAdminToken] = useState("");
  const [setupDomain, setSetupDomain] = useState("");
  const [setupAddress, setSetupAddress] = useState("");
  const [setupName, setSetupName] = useState("");
  const [settingUp, setSettingUp] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  async function handleAdminSetup(event: React.FormEvent) {
    event.preventDefault();
    const cleanUrl = baseUrl.trim().replace(/\/+$/, "");
    const token = adminToken.trim();
    const domain = setupDomain.trim().toLowerCase();
    if (!cleanUrl || !token || !domain) {
      setSetupError("Base URL, admin token dan domain wajib diisi.");
      return;
    }

    setSettingUp(true);
    setSetupError(null);
    try {
      const result = await adminSetupMailbox(cleanUrl, token, { tenantName: setupName, domain });
      const address = setupAddress.trim() || `me@${result.domain}`;
      setMailbox({ baseUrl: cleanUrl, apiKey: result.apiKey, fromAddr: address });
      setApiKey(result.apiKey);
      setFromAddr(address);
      setAdminToken("");
      toast({
        type: "success",
        title: "Mailbox siap",
        message: `Tenant untuk ${result.domain} dibuat dan API key tersimpan di browser ini.`,
      });
      setPage("inbox");
    } catch (e: unknown) {
      const err = e as { status?: number; message?: string; code?: string };
      const message =
        err?.status === 401
          ? "Admin token ditolak. Cek ADMIN_BOOTSTRAP_TOKEN di server."
          : err?.message || err?.code || "Setup gagal.";
      setSetupError(message);
      toast({ type: "error", title: "Setup gagal", message });
    } finally {
      setSettingUp(false);
    }
  }

  async function handleTest() {
    if (!baseUrl.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const ok = await checkServerHealth(baseUrl.trim());
      setTestResult(ok ? "ok" : "fail");
      if (ok) {
        toast({ type: "success", title: "Server reachable", message: "API server responded successfully." });
      } else {
        toast({ type: "error", title: "Server unreachable", message: "Could not reach /healthz endpoint on this host." });
      }
    } catch (e: unknown) {
      setTestResult("fail");
      toast({ type: "error", title: "Test failed", message: e instanceof Error ? e.message : "Network error" });
    } finally {
      setTesting(false);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleanUrl = baseUrl.trim().replace(/\/+$/, "");
    const cleanKey = apiKey.trim();
    const cleanFrom = fromAddr.trim();

    if (!cleanUrl || !cleanKey) {
      toast({ type: "error", title: "Required fields", message: "Base URL and API Key are required." });
      return;
    }

    setMailbox({
      baseUrl: cleanUrl,
      apiKey: cleanKey,
      fromAddr: cleanFrom,
    });

    toast({ type: "success", title: "Settings saved", message: "Connected to mailbox." });

    if (onSubmit) {
      onSubmit("inbox");
    } else {
      setPage("inbox");
    }
  }

  function handleDisconnect() {
    setMailbox(null);
    setApiKey("");
    setDisconnectOpen(false);
    toast({ type: "info", title: "Disconnected", message: "Mailbox connection cleared from this browser." });
  }

  return (
    <div className="settings-page">
      <ConfirmDialog
        open={disconnectOpen}
        title="Disconnect mailbox?"
        message="Your credentials will be removed from this browser. You can reconnect at any time."
        confirmLabel="Disconnect"
        danger
        onConfirm={handleDisconnect}
        onCancel={() => setDisconnectOpen(false)}
      />

      <div className="settings-container">
        <header className="settings-header">
          <p className="eyebrow">KONFIGURASI</p>
          <h2>Pengaturan Mailbox</h2>
          <p className="settings-desc">
            Hubungkan ke server remail milikmu. Kredensial disimpan hanya di browser ini.
          </p>
        </header>

        {!mailbox && (
          <section className="settings-card setup-card">
            <div className="settings-card-body">
              <div className="setup-head">
                <div>
                  <h3 className="setup-title">Belum punya API key?</h3>
                  <p className="field-hint">
                    Masukkan admin token server sekali untuk membuat tenant, domain, dan API key otomatis.
                  </p>
                </div>
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => setShowAdminSetup((value) => !value)}
                  aria-expanded={showAdminSetup}
                >
                  {showAdminSetup ? "Tutup" : "Buat sekarang"}
                </button>
              </div>

              {showAdminSetup && (
                <form className="setup-form" onSubmit={(event) => void handleAdminSetup(event)}>
                  <div className="field-group">
                    <label htmlFor="admin-token" className="field-label">
                      Admin bootstrap token <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="admin-token"
                      type="password"
                      className="field-input mono"
                      value={adminToken}
                      onChange={(event) => setAdminToken(event.target.value)}
                      placeholder="ADMIN_BOOTSTRAP_TOKEN dari .env server"
                      autoComplete="off"
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="setup-domain" className="field-label">
                      Domain email <span className="required" aria-hidden="true">*</span>
                    </label>
                    <input
                      id="setup-domain"
                      type="text"
                      className="field-input mono"
                      value={setupDomain}
                      onChange={(event) => setSetupDomain(event.target.value)}
                      placeholder="farzani.my.id"
                      required
                    />
                    <p className="field-hint">
                      Harus domain yang sudah diarahkan ke Cloudflare Email Routing + worker.
                    </p>
                  </div>
                  <div className="field-group">
                    <label htmlFor="setup-address" className="field-label">
                      Alamat pengirim default
                    </label>
                    <input
                      id="setup-address"
                      type="email"
                      className="field-input mono"
                      value={setupAddress}
                      onChange={(event) => setSetupAddress(event.target.value)}
                      placeholder={`me@${setupDomain || "domainmu.id"}`}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="setup-name" className="field-label">
                      Nama tenant
                    </label>
                    <input
                      id="setup-name"
                      type="text"
                      className="field-input"
                      value={setupName}
                      onChange={(event) => setSetupName(event.target.value)}
                      placeholder="Mailbox pribadi"
                    />
                  </div>

                  {setupError && (
                    <div className="alert alert-error" role="alert">
                      <span>{setupError}</span>
                    </div>
                  )}

                  <div className="setup-actions">
                    <button type="submit" className="button button-primary" disabled={settingUp}>
                      {settingUp && <span className="spinner" aria-hidden="true" />}
                      {settingUp ? "Menyiapkan…" : "Buat tenant & API key"}
                    </button>
                    <span className="field-hint">
                      API key hasil generate hanya ditampilkan sekali, lalu langsung disimpan di browser ini.
                    </span>
                  </div>
                </form>
              )}

              <p className="field-hint setup-admin-link">
                Sudah punya akun admin (email + password)?{" "}
                <button type="button" className="toggle-link" onClick={() => setPage("admin")}>
                  Masuk ke panel admin
                </button>
              </p>
            </div>
          </section>
        )}

        <form className="settings-card" onSubmit={handleSubmit}>
          <div className="settings-card-body">
            <div className="field-group">
              <label htmlFor="base-url" className="field-label">
                API Base URL <span className="required" aria-hidden="true">*</span>
              </label>
              <div className="input-with-button">
                <input
                  id="base-url"
                  type="url"
                  className="field-input mono"
                  value={baseUrl}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder="https://remail.farzani.my.id"
                  required
                />
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => void handleTest()}
                  disabled={testing || !baseUrl.trim()}
                >
                  {testing ? "Testing…" : "Test"}
                </button>
              </div>
              <p className="field-hint">
                Full origin of your remail API, including protocol. No trailing slash.
              </p>
              {testResult === "ok" && (
                <p className="field-hint text-success">Server endpoint verified.</p>
              )}
              {testResult === "fail" && (
                <p className="field-hint text-danger">Unable to reach /healthz on this host.</p>
              )}
            </div>

            <div className="field-group">
              <label htmlFor="api-key" className="field-label">
                API Key <span className="required" aria-hidden="true">*</span>
              </label>
              <div className="input-with-button">
                <input
                  id="api-key"
                  type={showKey ? "text" : "password"}
                  className="field-input mono"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="ek_..."
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                  title={showKey ? "Hide API key" : "Show API key"}
                >
                  {showKey ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      <line x1="1" y1="1" x2="23" y2="23" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="field-hint">
                Admin or tenant key. Used for authenticating all inbound & outbound API requests.
              </p>
            </div>

            <div className="field-group">
              <label htmlFor="from-addr" className="field-label">
                Default Sender Address <span className="field-optional">optional</span>
              </label>
              <input
                id="from-addr"
                type="email"
                className="field-input mono"
                value={fromAddr}
                onChange={(e) => setFromAddr(e.target.value)}
                placeholder="me@farzani.my.id"
              />
              <p className="field-hint">
                Default email used when composing new messages or replies.
              </p>
            </div>

            <div className="field-group">
              <label className="field-label">Appearance</label>
              <div className="segmented-control" role="group" aria-label="Theme selection">
                {(["system", "light", "dark"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`segment-btn${theme === t ? " active" : ""}`}
                    onClick={() => setTheme(t)}
                  >
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="settings-card-footer">
            {mailbox && (
              <button
                type="button"
                className="button button-danger"
                onClick={() => setDisconnectOpen(true)}
              >
                Disconnect
              </button>
            )}
            <div className="footer-actions-right">
              <button
                type="submit"
                className="button button-primary"
                disabled={!baseUrl.trim() || !apiKey.trim()}
              >
                Save & Connect
              </button>
            </div>
          </div>
        </form>

        <section className="settings-section info-card">
          <h3>About remail</h3>
          <p>
            Minimal, zero-slop personal mail client built for high performance, keyboard ergonomics,
            and complete privacy. No third-party analytics, no tracking pixels, direct server connection.
          </p>
          <div className="shortcuts-list">
            <h4>Keyboard Shortcuts</h4>
            <div className="shortcut-row">
              <span className="shortcut-desc">Compose new message</span>
              <kbd className="shortcut-key">C</kbd>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Go to Inbox</span>
              <kbd className="shortcut-key">I</kbd>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Go to Sent</span>
              <kbd className="shortcut-key">S</kbd>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Close reader or dialog</span>
              <kbd className="shortcut-key">Esc</kbd>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Send message / reply</span>
              <span className="shortcut-group">
                <kbd className="shortcut-key">⌘</kbd> + <kbd className="shortcut-key">Enter</kbd>
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}