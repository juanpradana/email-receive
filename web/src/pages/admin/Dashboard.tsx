import { useEffect, useState } from "react";
import type * as React from "react";
import {
  loadAdminSession,
  logout,
  listTenants,
  createTenant,
  addDomain,
  listKeys,
  createKey,
  revokeKey,
  type AdminSession,
  type AdminTenant,
  type AdminApiKey,
} from "../../lib/adminApi.js";

type Tab = "tenants" | "setup";

/** Tracks a CSS media query so lists can switch between cards and tables. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", update);
      return () => mql.removeEventListener("change", update);
    }
    // Safari < 14 fallback.
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, [query]);

  return matches;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function AdminDashboard({ onLoggedOut }: { onLoggedOut?: () => void } = {}) {
  const [session, setSession] = useState<AdminSession | null>(() => loadAdminSession());
  const [tab, setTab] = useState<Tab>("tenants");
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [selectedTenant, setSelectedTenant] = useState<AdminTenant | null>(null);
  const [keys, setKeys] = useState<AdminApiKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // New tenant form
  const [newTenantName, setNewTenantName] = useState("");
  // Add domain form
  const [newDomain, setNewDomain] = useState("");
  // New key form
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScopes, setNewKeyScopes] = useState<string[]>(["read"]);

  const narrow = useMediaQuery("(max-width: 639px)");
  const drawer = useMediaQuery("(max-width: 899px)");

  async function refreshTenants() {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const t = await listTenants(session);
      setTenants(t);
      if (selectedTenant && t.length > 0) {
        const updated = t.find((x) => x.id === selectedTenant.id);
        if (updated) setSelectedTenant(updated);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load tenants");
    } finally {
      setLoading(false);
    }
  }

  async function refreshKeys(tenantId: string) {
    if (!session) return;
    try {
      const k = await listKeys(session, tenantId);
      setKeys(k);
    } catch {
      setKeys([]);
    }
  }

  useEffect(() => {
    void refreshTenants();
  }, [session]);

  useEffect(() => {
    if (selectedTenant) void refreshKeys(selectedTenant.id);
    else setKeys([]);
  }, [selectedTenant?.id]);

  if (!session) {
    // No admin session in this browser: the parent renders the login form.
    return null;
  }

  function show(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  }

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !newTenantName.trim()) return;
    try {
      const t = await createTenant(session, newTenantName.trim());
      setNewTenantName("");
      show(`Tenant "${t.name}" created`);
      await refreshTenants();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to create tenant");
    }
  }

  async function handleAddDomain(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !selectedTenant || !newDomain.trim()) return;
    try {
      await addDomain(session, selectedTenant.id, newDomain.trim());
      setNewDomain("");
      show(`Added domain "${newDomain.trim()}"`);
      await refreshTenants();
      if (selectedTenant) setSelectedTenant({ ...selectedTenant });
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : "Failed to add domain";
      if (msg.includes("409") || /already/i.test(msg)) setError("This domain is already registered");
      else setError(msg);
    }
  }

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
    if (!session || !selectedTenant || !newKeyName.trim()) return;
    try {
      const result = await createKey(session, selectedTenant.id, newKeyName.trim(), newKeyScopes);
      setNewKeyName("");
      setNewKeyScopes(["read"]);
      show(`Key "${result.apiKey.name}" created`);
      await refreshKeys(selectedTenant.id);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to create key");
    }
  }

  async function handleRevokeKey(keyId: string) {
    if (!session || !selectedTenant) return;
    try {
      await revokeKey(session, selectedTenant.id, keyId);
      show("Key revoked");
      await refreshKeys(selectedTenant.id);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to revoke key");
    }
  }

  async function handleLogout() {
    if (session) await logout(session);
    setSession(null);
    if (onLoggedOut) onLoggedOut();
    else window.location.href = "/";
  }

  const totalDomains = tenants.reduce((count, tenant) => count + tenant.domains.length, 0);

  return (
    <div
      style={{
        ...styles.page,
        paddingTop: drawer
          ? "calc(var(--header-height) + var(--safe-top) + 1rem)"
          : "1.5rem",
        paddingBottom: drawer
          ? "calc(var(--mobile-nav-height) + var(--safe-bottom) + 1.5rem)"
          : "1.5rem",
        paddingLeft: narrow ? "0.75rem" : "1.5rem",
        paddingRight: narrow ? "0.75rem" : "1.5rem",
      }}
    >
      <div style={styles.shell}>
        <header style={styles.header}>
          <div style={styles.headerLeft}>
            <div style={styles.titleBlock}>
              <p style={styles.eyebrow}>Admin console</p>
              <h1 style={styles.title}>Admin</h1>
            </div>
            <nav style={styles.nav} aria-label="Admin sections">
              <button
                type="button"
                className={`button ${tab === "tenants" ? "button-primary" : "button-secondary"}`}
                onClick={() => setTab("tenants")}
                aria-current={tab === "tenants" ? "page" : undefined}
              >
                Tenants
              </button>
              <button
                type="button"
                className={`button ${tab === "setup" ? "button-primary" : "button-secondary"}`}
                onClick={() => setTab("setup")}
                aria-current={tab === "setup" ? "page" : undefined}
              >
                User setup
              </button>
            </nav>
          </div>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void handleLogout()}
            style={styles.logout}
          >
            Log out
          </button>
        </header>

        {toast && (
          <div
            role="status"
            style={{
              ...styles.toast,
              bottom: drawer
                ? "calc(var(--mobile-nav-height) + var(--safe-bottom) + 1rem)"
                : "1.5rem",
            }}
          >
            {toast}
          </div>
        )}

        <main style={styles.main}>
          {error && (
            <div className="alert alert-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError(null)}
                style={styles.alertClose}
              >
                ×
              </button>
            </div>
          )}

          {tab === "tenants" && (
            <div style={styles.stack}>
              {!narrow && (
                <div style={styles.stats}>
                  <div className="info-card" style={styles.stat}>
                    <span style={styles.statLabel}>Tenants</span>
                    <strong style={styles.statValue}>{tenants.length}</strong>
                  </div>
                  <div className="info-card" style={styles.stat}>
                    <span style={styles.statLabel}>Sender domains</span>
                    <strong style={styles.statValue}>{totalDomains}</strong>
                  </div>
                  <div className="info-card" style={styles.stat}>
                    <span style={styles.statLabel}>API keys for selection</span>
                    <strong style={styles.statValue}>{selectedTenant ? keys.length : 0}</strong>
                  </div>
                </div>
              )}

              {/* Create tenant */}
              <section className="settings-card">
                <div className="settings-card-body">
                  <div style={styles.sectionHead}>
                    <h2 style={styles.sectionTitle}>Create tenant</h2>
                    <p style={styles.sectionDesc}>
                      A tenant groups sender domains and API keys for one mailbox owner.
                    </p>
                  </div>
                  <form onSubmit={handleCreateTenant} style={styles.inlineForm}>
                    <input
                      className="field-input"
                      value={newTenantName}
                      onChange={(e) => setNewTenantName(e.target.value)}
                      placeholder="Tenant name (e.g. Farzani)"
                      aria-label="Tenant name"
                      autoComplete="off"
                      style={styles.growInput}
                    />
                    <button
                      type="submit"
                      className="button button-primary"
                      disabled={!newTenantName.trim()}
                    >
                      Create
                    </button>
                  </form>
                </div>
              </section>

              {/* Tenant list */}
              <section className="settings-card">
                <div className="settings-card-body">
                  <div style={styles.sectionHeadRow}>
                    <h2 style={styles.sectionTitle}>Tenants</h2>
                    {tenants.length > 0 && (
                      <span className="count">{tenants.length} total</span>
                    )}
                  </div>

                  {tenants.length === 0 ? (
                    <div className="empty-state" style={styles.emptyState}>
                      <h3>{loading ? "Loading…" : "No tenants yet"}</h3>
                      <p>
                        {loading
                          ? "Fetching tenants from the server."
                          : "Create your first tenant above to start provisioning mailboxes."}
                      </p>
                    </div>
                  ) : narrow ? (
                    <div style={styles.cardList}>
                      {tenants.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTenant(t)}
                          aria-pressed={selectedTenant?.id === t.id}
                          style={{
                            ...styles.listCard,
                            ...(selectedTenant?.id === t.id ? styles.listCardSelected : {}),
                          }}
                        >
                          <span style={styles.listCardHead}>
                            <span style={styles.listCardTitle}>{t.name}</span>
                            <span className="status-pill status-pill--inbound">
                              {t.domains.length} {t.domains.length === 1 ? "domain" : "domains"}
                            </span>
                          </span>
                          <span style={styles.metaRow}>
                            <span style={styles.metaLabel}>Domains</span>
                            <span style={styles.metaValue}>{t.domains.join(", ") || "—"}</span>
                          </span>
                          <span style={styles.metaRow}>
                            <span style={styles.metaLabel}>Created</span>
                            <span style={styles.metaValue}>{formatDate(t.createdAt)}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={styles.tableWrap}>
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th style={styles.th}>Name</th>
                            <th style={styles.th}>Domains</th>
                            <th style={styles.th}>Keys</th>
                            <th style={styles.th}>Created</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tenants.map((t) => (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedTenant(t)}
                              style={{
                                ...styles.tr,
                                ...(selectedTenant?.id === t.id ? styles.trSelected : {}),
                              }}
                            >
                              <td style={styles.td}>{t.name}</td>
                              <td style={styles.td}>{t.domains.join(", ") || "—"}</td>
                              <td style={styles.td}>{selectedTenant?.id === t.id ? keys.length : "…"}</td>
                              <td style={styles.td}>{formatDate(t.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              {/* Selected tenant detail */}
              {selectedTenant && (
                <section className="settings-card">
                  <div className="settings-card-body">
                    <div style={styles.sectionHead}>
                      <h2 style={styles.sectionTitle}>{selectedTenant.name}</h2>
                      <p style={styles.sectionDesc}>
                        {selectedTenant.domains.join(", ") || "No sender domains yet."}
                      </p>
                    </div>

                    {/* Add domain */}
                    <form onSubmit={handleAddDomain} style={styles.inlineForm}>
                      <input
                        className="field-input"
                        value={newDomain}
                        onChange={(e) => setNewDomain(e.target.value)}
                        placeholder="example.com"
                        aria-label="Sender domain"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        inputMode="url"
                        style={styles.growInput}
                      />
                      <button
                        type="submit"
                        className="button button-primary"
                        disabled={!newDomain.trim()}
                      >
                        Add domain
                      </button>
                    </form>

                    <div style={styles.divider} />

                    <div style={styles.sectionHeadRow}>
                      <h3 style={styles.subTitle}>API keys</h3>
                      {keys.length > 0 && <span className="count">{keys.length} total</span>}
                    </div>

                    {keys.length === 0 ? (
                      <p style={styles.muted}>
                        No API keys yet. Create one below to connect a mailbox to this tenant.
                      </p>
                    ) : narrow ? (
                      <div style={styles.cardList}>
                        {keys.map((k) => (
                          <div key={k.id} style={styles.listCardStatic}>
                            <div style={styles.listCardHead}>
                              <span style={styles.listCardTitle}>{k.name}</span>
                              {k.revokedAt ? (
                                <span className="status-pill status-pill--failed">Revoked</span>
                              ) : (
                                <span className="status-pill status-pill--sent">Active</span>
                              )}
                            </div>
                            <div style={styles.metaRow}>
                              <span style={styles.metaLabel}>Prefix</span>
                              <span style={styles.metaValue}>
                                <code style={styles.metaCode}>{k.prefix}…</code>
                              </span>
                            </div>
                            <div style={styles.metaRow}>
                              <span style={styles.metaLabel}>Scopes</span>
                              <span style={styles.metaValue}>{k.scopes.join(", ")}</span>
                            </div>
                            <div style={styles.metaRow}>
                              <span style={styles.metaLabel}>Created</span>
                              <span style={styles.metaValue}>{formatDate(k.createdAt)}</span>
                            </div>
                            {!k.revokedAt && (
                              <button
                                type="button"
                                className="button button-ghost-danger"
                                onClick={() => void handleRevokeKey(k.id)}
                                style={styles.cardAction}
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={styles.tableWrap}>
                        <table style={styles.table}>
                          <thead>
                            <tr>
                              <th style={styles.th}>Name</th>
                              <th style={styles.th}>Prefix</th>
                              <th style={styles.th}>Scopes</th>
                              <th style={styles.th}>Status</th>
                              <th style={styles.thRight} aria-label="Actions" />
                            </tr>
                          </thead>
                          <tbody>
                            {keys.map((k) => (
                              <tr key={k.id} style={styles.tr}>
                                <td style={styles.td}>{k.name}</td>
                                <td style={styles.td}>
                                  <code style={styles.codeCell}>{k.prefix}…</code>
                                </td>
                                <td style={styles.td}>{k.scopes.join(", ")}</td>
                                <td style={styles.td}>
                                  {k.revokedAt ? (
                                    <span className="status-pill status-pill--failed">Revoked</span>
                                  ) : (
                                    <span className="status-pill status-pill--sent">Active</span>
                                  )}
                                </td>
                                <td style={styles.tdRight}>
                                  {!k.revokedAt && (
                                    <button
                                      type="button"
                                      className="button button-ghost-danger"
                                      onClick={() => void handleRevokeKey(k.id)}
                                    >
                                      Revoke
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Create key */}
                    <form onSubmit={handleCreateKey} style={styles.inlineForm}>
                      <input
                        className="field-input"
                        value={newKeyName}
                        onChange={(e) => setNewKeyName(e.target.value)}
                        placeholder="Key name"
                        aria-label="Key name"
                        autoComplete="off"
                        style={styles.growInput}
                      />
                      <label style={styles.scopeLabel}>
                        <input
                          type="checkbox"
                          checked={newKeyScopes.includes("read")}
                          onChange={(e) =>
                            setNewKeyScopes(
                              e.target.checked
                                ? [...newKeyScopes, "read"]
                                : newKeyScopes.filter((s) => s !== "read"),
                            )
                          }
                          style={styles.checkbox}
                        />
                        read
                      </label>
                      <label style={styles.scopeLabel}>
                        <input
                          type="checkbox"
                          checked={newKeyScopes.includes("admin")}
                          onChange={(e) =>
                            setNewKeyScopes(
                              e.target.checked
                                ? [...newKeyScopes, "admin"]
                                : newKeyScopes.filter((s) => s !== "admin"),
                            )
                          }
                          style={styles.checkbox}
                        />
                        admin
                      </label>
                      <button
                        type="submit"
                        className="button button-primary"
                        disabled={!newKeyName.trim() || newKeyScopes.length === 0}
                      >
                        Create key
                      </button>
                    </form>
                  </div>
                </section>
              )}
            </div>
          )}

          {tab === "setup" && (
            <UserSetupPanel
              session={session}
              narrow={narrow}
              onCreated={(u) => {
                show(`User setup ready for ${u.fromAddr}`);
                setTab("tenants");
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function UserSetupPanel({
  session,
  narrow,
  onCreated,
}: {
  session: AdminSession;
  narrow: boolean;
  onCreated: (u: { fromAddr: string }) => void;
}) {
  const [tenantId, setTenantId] = useState("");
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [domain, setDomain] = useState("");
  const [fromAddr, setFromAddr] = useState("");
  const [result, setResult] = useState<{ baseUrl: string; apiKey: string; fromAddr: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void listTenants(session).then(setTenants).catch(() => setTenants([]));
  }, [session]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!tenantId || !domain.trim() || !fromAddr.trim()) return;
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      try {
        await addDomain(session, tenantId, domain.trim());
      } catch (domainErr) {
        const message = domainErr instanceof Error ? domainErr.message : "";
        // Re-provisioning an existing mailbox is fine: keep the domain as-is.
        if (!message.includes("409") && !/already/i.test(message)) throw domainErr;
      }
      const keyRes = await createKey(session, tenantId, "user-key", ["read", "admin"]);
      const baseUrl = window.location.origin;
      setResult({ baseUrl, apiKey: keyRes.apiKey.plaintext, fromAddr: fromAddr.trim() });
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Failed to create user setup");
    } finally {
      setLoading(false);
    }
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      },
      () => console.error("Failed to copy API key"),
    );
  }

  return (
    <div style={styles.stack}>
      <section className="settings-card">
        <div className="settings-card-body">
          <div style={styles.sectionHead}>
            <h2 style={styles.sectionTitle}>Create mailbox user</h2>
            <p style={styles.sectionDesc}>
              Pick a tenant, attach a sender domain and generate an API key. The key is shown
              once — copy it before leaving this page.
            </p>
          </div>

          <form onSubmit={handleGenerate} style={styles.columnForm}>
            <div className="field-group">
              <label className="field-label" htmlFor="setup-tenant">Tenant</label>
              <select
                id="setup-tenant"
                className="field-input"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                style={styles.select}
              >
                <option value="">Select tenant…</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="setup-domain">Sender domain</label>
              <input
                id="setup-domain"
                className="field-input"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="yourdomain.com"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="url"
                style={styles.input}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="setup-from">Default sender address</label>
              <input
                id="setup-from"
                className="field-input"
                type="email"
                value={fromAddr}
                onChange={(e) => setFromAddr(e.target.value)}
                placeholder={`me@${domain || "example.com"}`}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="email"
                style={styles.input}
              />
              <p className="field-hint">Used as the From address for mail sent from this mailbox.</p>
            </div>

            <button
              type="submit"
              className="button button-primary"
              disabled={loading || !tenantId || !domain.trim() || !fromAddr.trim()}
              style={narrow ? styles.fullButton : undefined}
            >
              {loading ? "Creating…" : "Generate user key"}
            </button>
          </form>

          {error && (
            <div className="alert alert-error" role="alert">
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div style={styles.resultCard}>
              <h3 style={styles.resultTitle}>User credentials</h3>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>Base URL</span>
                <code style={styles.credValue}>{result.baseUrl}</code>
              </div>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>API key</span>
                <code style={styles.credValue}>{result.apiKey}</code>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => copyToClipboard(result.apiKey)}
                  style={styles.copyButton}
                >
                  {copied ? "Copied" : "Copy key"}
                </button>
              </div>
              <div style={styles.credRow}>
                <span style={styles.credLabel}>From address</span>
                <code style={styles.credValue}>{result.fromAddr}</code>
              </div>
              <p style={styles.resultHint}>
                Share these with the user. They can paste them into the webmail Settings page.
              </p>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onCreated({ fromAddr: result.fromAddr })}
                style={narrow ? styles.fullButton : styles.doneButton}
              >
                Done
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    background: "var(--color-bg)",
    fontFamily: "var(--font-sans)",
    color: "var(--color-fg)",
  },
  shell: {
    width: "100%",
    maxWidth: "980px",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
    minWidth: 0,
  },
  header: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.75rem",
    padding: "0.75rem 1rem",
    background: "var(--color-bg-elevated)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-lg)",
    boxShadow: "var(--shadow-sm)",
    minWidth: 0,
  },
  headerLeft: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.75rem",
    minWidth: 0,
  },
  titleBlock: { minWidth: 0 },
  eyebrow: {
    margin: 0,
    fontSize: "0.6875rem",
    fontWeight: 600,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "var(--color-fg-subtle)",
  },
  title: { margin: 0, fontSize: "1.25rem", color: "var(--color-fg)" },
  nav: { display: "flex", flexWrap: "wrap", gap: "0.375rem" },
  logout: { flexShrink: 0 },
  main: { display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 },
  stack: { display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 },
  stats: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
    gap: "0.75rem",
  },
  stat: { padding: "0.75rem 1rem", display: "flex", flexDirection: "column", gap: "0.125rem" },
  statLabel: {
    fontSize: "0.6875rem",
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--color-fg-subtle)",
  },
  statValue: { fontSize: "1.25rem", color: "var(--color-fg)" },
  sectionHead: { display: "flex", flexDirection: "column", gap: "0.125rem", minWidth: 0 },
  sectionHeadRow: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "0.5rem",
    minWidth: 0,
  },
  sectionTitle: { margin: 0, fontSize: "1rem", color: "var(--color-fg)", overflowWrap: "anywhere" },
  subTitle: { margin: 0, fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-fg)" },
  sectionDesc: {
    margin: 0,
    fontSize: "0.8125rem",
    lineHeight: 1.5,
    color: "var(--color-fg-muted)",
    overflowWrap: "anywhere",
  },
  muted: { margin: 0, fontSize: "0.8125rem", color: "var(--color-fg-muted)" },
  inlineForm: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.5rem",
    minWidth: 0,
  },
  growInput: { flex: "1 1 200px", minWidth: 0 },
  input: { width: "100%", minWidth: 0 },
  select: { width: "100%", minWidth: 0 },
  columnForm: { display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 },
  scopeLabel: {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    fontSize: "0.8125rem",
    color: "var(--color-fg-muted)",
    whiteSpace: "nowrap",
  },
  checkbox: { margin: 0, accentColor: "var(--color-accent)" },
  divider: { height: "1px", background: "var(--color-border)", margin: "0.25rem 0" },
  tableWrap: {
    width: "100%",
    minWidth: 0,
    overflowX: "auto",
    WebkitOverflowScrolling: "touch",
  },
  table: { width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" },
  th: {
    padding: "0.5rem 0.625rem",
    textAlign: "left",
    borderBottom: "1px solid var(--color-border)",
    color: "var(--color-fg-subtle)",
    fontWeight: 600,
    fontSize: "0.6875rem",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    whiteSpace: "nowrap",
  },
  thRight: {
    padding: "0.5rem 0.625rem",
    textAlign: "right",
    borderBottom: "1px solid var(--color-border)",
    color: "var(--color-fg-subtle)",
    fontWeight: 600,
    fontSize: "0.6875rem",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    whiteSpace: "nowrap",
  },
  tr: { borderBottom: "1px solid var(--color-border)", cursor: "pointer" },
  trSelected: { background: "var(--color-accent-soft)" },
  td: {
    padding: "0.5rem 0.625rem",
    color: "var(--color-fg)",
    verticalAlign: "top",
    overflowWrap: "anywhere",
    wordBreak: "break-word",
  },
  tdRight: {
    padding: "0.5rem 0.625rem",
    color: "var(--color-fg)",
    verticalAlign: "middle",
    textAlign: "right",
    whiteSpace: "nowrap",
  },
  codeCell: {
    fontFamily: "var(--font-mono)",
    fontSize: "0.75rem",
    overflowWrap: "anywhere",
    wordBreak: "break-all",
  },
  cardList: { display: "flex", flexDirection: "column", gap: "0.625rem", minWidth: 0 },
  listCard: {
    display: "flex",
    flexDirection: "column",
    gap: "0.375rem",
    width: "100%",
    minWidth: 0,
    padding: "0.75rem",
    font: "inherit",
    textAlign: "left",
    color: "inherit",
    background: "var(--color-bg-elevated)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-md)",
    boxSizing: "border-box",
    cursor: "pointer",
  },
  listCardSelected: {
    borderColor: "var(--color-accent)",
    background: "var(--color-accent-soft)",
  },
  listCardStatic: {
    display: "flex",
    flexDirection: "column",
    gap: "0.375rem",
    width: "100%",
    minWidth: 0,
    padding: "0.75rem",
    background: "var(--color-bg-sunken)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-md)",
    boxSizing: "border-box",
  },
  listCardHead: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.375rem",
    minWidth: 0,
  },
  listCardTitle: {
    fontSize: "0.875rem",
    fontWeight: 600,
    minWidth: 0,
    overflowWrap: "anywhere",
  },
  metaRow: {
    display: "grid",
    gridTemplateColumns: "5.5rem minmax(0, 1fr)",
    gap: "0.5rem",
    alignItems: "start",
    fontSize: "0.8125rem",
    minWidth: 0,
  },
  metaLabel: { color: "var(--color-fg-subtle)" },
  metaValue: {
    color: "var(--color-fg-muted)",
    minWidth: 0,
    overflowWrap: "anywhere",
    wordBreak: "break-word",
  },
  metaCode: {
    display: "inline-block",
    maxWidth: "100%",
    padding: "0.0625rem 0.375rem",
    fontFamily: "var(--font-mono)",
    fontSize: "0.75rem",
    background: "var(--color-bg-elevated)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-xs)",
    overflowWrap: "anywhere",
    wordBreak: "break-all",
  },
  cardAction: { alignSelf: "flex-start", marginTop: "0.125rem" },
  emptyState: { padding: "1.5rem 1rem" },
  toast: {
    position: "fixed",
    left: "50%",
    transform: "translateX(-50%)",
    maxWidth: "calc(100vw - 2rem)",
    boxSizing: "border-box",
    padding: "0.625rem 1rem",
    fontSize: "0.8125rem",
    textAlign: "center",
    color: "var(--color-bg)",
    background: "var(--color-fg)",
    borderRadius: "var(--radius-md)",
    boxShadow: "var(--shadow-lg)",
    overflowWrap: "anywhere",
    zIndex: 100,
  },
  alertClose: { marginLeft: "auto", flexShrink: 0 },
  resultCard: {
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
    minWidth: 0,
    padding: "1rem",
    background: "var(--color-bg-sunken)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-md)",
  },
  resultTitle: { margin: 0, fontSize: "0.9375rem", color: "var(--color-fg)" },
  credRow: { display: "flex", flexDirection: "column", gap: "0.25rem", minWidth: 0 },
  credLabel: {
    fontSize: "0.6875rem",
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--color-fg-subtle)",
  },
  credValue: {
    display: "block",
    minWidth: 0,
    padding: "0.5rem 0.625rem",
    fontFamily: "var(--font-mono)",
    fontSize: "0.8125rem",
    lineHeight: 1.5,
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    wordBreak: "break-all",
    color: "var(--color-fg)",
    background: "var(--color-bg-elevated)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-sm)",
  },
  copyButton: { alignSelf: "flex-start" },
  resultHint: {
    margin: 0,
    fontSize: "0.75rem",
    lineHeight: 1.5,
    color: "var(--color-fg-muted)",
    overflowWrap: "anywhere",
  },
  doneButton: { alignSelf: "flex-start" },
  fullButton: { width: "100%" },
};
