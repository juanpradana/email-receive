import { useEffect, useState } from "react";
import type * as React from "react";
import { loadAdminSession, saveAdminSession, login, clearAdminSession } from "../../lib/adminApi.js";

/** Tracks a CSS media query so the card can react to viewport changes. */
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

export function AdminLogin({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [baseUrl, setBaseUrl] = useState(
    loadAdminSession()?.baseUrl ?? window.location.origin,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const isDrawer = useMediaQuery("(max-width: 899px)");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!baseUrl.trim() || !email.trim() || !password) return;
    setLoading(true);
    setError(null);
    try {
      const token = await login(baseUrl, email, password);
      saveAdminSession({ token, baseUrl: baseUrl.trim() });
      if (onSuccess) onSuccess();
      else window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  const disabled = loading || !baseUrl.trim() || !email.trim() || !password;

  return (
    <div
      style={{
        ...styles.wrap,
        paddingTop: isDrawer
          ? "calc(var(--header-height) + var(--safe-top) + 1.5rem)"
          : "2rem",
        paddingBottom: isDrawer
          ? "calc(var(--mobile-nav-height) + var(--safe-bottom) + 1.5rem)"
          : "2rem",
      }}
    >
      <form onSubmit={submit} style={styles.card}>
        <div style={styles.brandRow}>
          <span style={styles.brandIcon} aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <rect x="2.5" y="5" width="19" height="14" rx="3.5" stroke="currentColor" strokeWidth="1.7" />
              <path
                d="m3.5 8 8.5 5.5L20.5 8"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div style={styles.brandCopy}>
            <p className="eyebrow" style={styles.eyebrow}>remail</p>
            <h2 style={styles.heading}>Admin sign in</h2>
          </div>
        </div>
        <p style={styles.help}>
          Sign in with your admin credentials to manage tenants, sender domains and API keys.
        </p>

        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="field-group">
          <label className="field-label" htmlFor="admin-base-url">API base URL</label>
          <input
            id="admin-base-url"
            className="field-input"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://mail.example.com"
            autoComplete="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            style={styles.input}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="admin-email">Email</label>
          <input
            id="admin-email"
            className="field-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@example.com"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
            style={styles.input}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="admin-password">Password</label>
          <input
            id="admin-password"
            className="field-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            style={styles.input}
          />
        </div>

        <button
          type="submit"
          className="button button-primary"
          disabled={disabled}
          style={styles.submit}
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            clearAdminSession();
            window.location.href = "/";
          }}
          style={styles.secondary}
        >
          Back to webmail
        </button>
      </form>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    minHeight: "100vh",
    paddingLeft: "1rem",
    paddingRight: "1rem",
    boxSizing: "border-box",
    background: "var(--color-bg)",
  },
  card: {
    width: "100%",
    maxWidth: "400px",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: "0.875rem",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--radius-lg)",
    padding: "1.5rem",
    boxSizing: "border-box",
    background: "var(--color-bg-elevated)",
    boxShadow: "var(--shadow-sm)",
  },
  brandRow: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
    minWidth: 0,
  },
  brandIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "40px",
    height: "40px",
    flexShrink: 0,
    borderRadius: "var(--radius-md)",
    background: "var(--color-accent-soft)",
    color: "var(--color-accent)",
  },
  brandCopy: { minWidth: 0 },
  eyebrow: { margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", fontSize: "0.6875rem" },
  heading: { margin: 0, fontSize: "1.25rem", color: "var(--color-fg)" },
  help: {
    margin: 0,
    fontSize: "0.8125rem",
    lineHeight: 1.5,
    color: "var(--color-fg-muted)",
    overflowWrap: "anywhere",
  },
  input: { width: "100%", minWidth: 0 },
  submit: { width: "100%", marginTop: "0.125rem" },
  secondary: { width: "100%" },
};
