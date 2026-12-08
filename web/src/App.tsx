import {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { Inbox } from "./pages/Inbox.js";
import { Read } from "./pages/Read.js";
import { Sent } from "./pages/Sent.js";
import { SentDetail } from "./pages/SentDetail.js";
import { Compose } from "./pages/Compose.js";
import { Settings } from "./pages/Settings.js";
import { Toasts } from "./components/Toasts.js";
import { checkServerHealth } from "./lib/api.js";
import { loadMailbox, saveMailbox, clearMailbox } from "./lib/mailbox.js";
import { loadAdminSession } from "./lib/adminApi.js";
import { AdminLogin } from "./pages/admin/Login.js";
import { AdminDashboard } from "./pages/admin/Dashboard.js";
import type { Mailbox, Page, Theme, Toast } from "./lib/types.js";

/** Tri-state so the sidebar can show "checking" instead of a false "offline". */
export type Health = "checking" | "online" | "offline";

interface AppContextValue {
  mailbox: Mailbox | null;
  setMailbox: (m: Mailbox | null) => void;
  page: Page;
  setPage: (p: Page) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  toasts: Toast[];
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
  openMessage: (id: string) => void;
  openOutbound: (id: string) => void;
  closeReader: () => void;
  messageId: string | null;
  outboundId: string | null;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  health: Health;
  checkHealth: () => Promise<void>;
  /** Unread inbound total, kept in sync by the list/reader views. */
  unreadCount: number;
  setUnreadCount: (count: number) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}

const THEMES: Array<{ id: Theme; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "Auto" },
];

const NAV: Array<{ page: Page; label: string; shortcut?: string }> = [
  { page: "inbox", label: "Inbox" },
  { page: "sent", label: "Sent" },
];

function InboxIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 13h4l1.5 3h7l1.5-3h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 5h13l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18v-5l2.5-8Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function SentIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M21.5 2.5 2.5 10l7 2.5M21.5 2.5 14 21.5l-2.5-7M21.5 2.5l-12 10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function ComposeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.05A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.05A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.05a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.05a1.7 1.7 0 0 0-1.55 1Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AdminIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3 4.5 6v5.4c0 4.4 3.1 8.1 7.5 9.6 4.4-1.5 7.5-5.2 7.5-9.6V6L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const NAV_ICONS: Record<string, ReactNode> = {
  inbox: <InboxIcon />,
  sent: <SentIcon />,
  compose: <ComposeIcon />,
  settings: <SettingsIcon />,
  admin: <AdminIcon />,
  read: <InboxIcon />,
  "sent-detail": <SentIcon />,
};

/** Migrates a config written by an earlier build (single JSON blob). */
function readLegacyMailbox(): Mailbox | null {
  try {
    const raw = localStorage.getItem("mailbox");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Mailbox>;
    if (!parsed?.baseUrl || !parsed?.apiKey) return null;
    return {
      baseUrl: parsed.baseUrl.replace(/\/+$/, ""),
      apiKey: parsed.apiKey,
      fromAddr: parsed.fromAddr ?? "",
    };
  } catch {
    return null;
  }
}

export function App() {
  const [mailbox, setMailboxState] = useState<Mailbox | null>(null);
  const [page, setPage] = useState<Page>("inbox");
  const [theme, setTheme] = useState<Theme>("system");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [messageId, setMessageId] = useState<string | null>(null);
  const [outboundId, setOutboundId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [health, setHealth] = useState<Health>("checking");
  const [unreadCount, setUnreadCount] = useState(0);
  const [adminAuthed, setAdminAuthed] = useState(() => Boolean(loadAdminSession()));
  /** Which list the reader was opened from, so "back" returns there. */
  const readerOriginRef = useRef<"inbox" | "sent">("inbox");
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const firstNavRef = useRef<HTMLButtonElement>(null);
  const shouldRestoreFocus = useRef(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (t: Omit<Toast, "id">) => {
      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      setToasts((prev) => [...prev.slice(-4), { ...t, id }]);
      if (t.type !== "error") {
        setTimeout(() => dismissToast(id), t.duration ?? 5000);
      }
    },
    [dismissToast]
  );

  const setMailbox = useCallback((next: Mailbox | null) => {
    setMailboxState(next);
    if (next) saveMailbox(next);
    else clearMailbox();
  }, []);

  const openMessage = useCallback((id: string) => {
    readerOriginRef.current = "inbox";
    setMessageId(id);
    setOutboundId(null);
    setPage("read");
    setSidebarOpen(false);
  }, []);

  const openOutbound = useCallback((id: string) => {
    readerOriginRef.current = "sent";
    setOutboundId(id);
    setMessageId(null);
    setPage("sent-detail");
    setSidebarOpen(false);
  }, []);

  const closeReader = useCallback(() => {
    setPage(readerOriginRef.current);
    setMessageId(null);
    setOutboundId(null);
  }, []);

  const checkHealth = useCallback(async () => {
    if (!mailbox?.baseUrl) {
      setHealth("checking");
      return;
    }
    const ok = await checkServerHealth(mailbox.baseUrl);
    setHealth(ok ? "online" : "offline");
  }, [mailbox?.baseUrl]);

  /* Boot: restore credentials and theme preference */
  useEffect(() => {
    const restored = loadMailbox() ?? readLegacyMailbox();
    if (restored) {
      setMailboxState(restored);
      // Fold the legacy key into the canonical storage keys.
      saveMailbox(restored);
      try {
        localStorage.removeItem("mailbox");
      } catch {
        // ignore
      }
    }
    const savedTheme = localStorage.getItem("theme");
    if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") {
      setTheme(savedTheme);
    }
  }, []);

  /* Theme: drive the [data-theme] attribute the stylesheet reads */
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme === "system" ? "" : theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  /* Health polling */
  useEffect(() => {
    void checkHealth();
    const timer = window.setInterval(() => void checkHealth(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkHealth();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [checkHealth]);

  /* Drawer: scroll lock, focus in on open, focus back on close */
  useEffect(() => {
    if (!sidebarOpen) {
      if (shouldRestoreFocus.current) {
        shouldRestoreFocus.current = false;
        hamburgerRef.current?.focus();
      }
      return;
    }
    firstNavRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [sidebarOpen]);

  /* Close the drawer whenever the route changes */
  useEffect(() => {
    setSidebarOpen(false);
  }, [page, messageId, outboundId]);

  /* Global shortcuts */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable === true;

      if (event.key === "Escape" && sidebarOpen) {
        event.preventDefault();
        setSidebarOpen(false);
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "c") {
        event.preventDefault();
        setPage("compose");
      } else if (event.key === "g") {
        event.preventDefault();
        setPage("inbox");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  const activeNav: Page = useMemo(() => {
    if (page === "read") return "inbox";
    if (page === "sent-detail") return "sent";
    return page;
  }, [page]);

  const host = useMemo(() => {
    if (!mailbox?.baseUrl) return "not connected";
    try {
      return new URL(mailbox.baseUrl).host;
    } catch {
      return mailbox.baseUrl;
    }
  }, [mailbox?.baseUrl]);

  const ctx: AppContextValue = useMemo(
    () => ({
      mailbox,
      setMailbox,
      page,
      setPage,
      theme,
      setTheme,
      toasts,
      toast,
      dismissToast,
      openMessage,
      openOutbound,
      closeReader,
      messageId,
      outboundId,
      sidebarOpen,
      setSidebarOpen,
      health,
      checkHealth,
      unreadCount,
      setUnreadCount,
    }),
    [
      mailbox,
      setMailbox,
      page,
      theme,
      toasts,
      toast,
      dismissToast,
      openMessage,
      openOutbound,
      closeReader,
      messageId,
      outboundId,
      sidebarOpen,
      health,
      checkHealth,
      unreadCount,
    ]
  );

  const healthLabel =
    health === "online" ? "Connected" : health === "offline" ? "Offline" : "Checking...";

  const renderPage = () => {
    switch (page) {
      case "read":
        return messageId ? <Read messageId={messageId} /> : <Inbox />;
      case "sent-detail":
        return outboundId ? <SentDetail outboundId={outboundId} /> : <Sent />;
      case "sent":
        return <Sent />;
      case "compose":
        return <Compose />;
      case "settings":
        return <Settings />;
      case "admin":
        return adminAuthed ? (
          <AdminDashboard onLoggedOut={() => setAdminAuthed(false)} />
        ) : (
          <AdminLogin onSuccess={() => setAdminAuthed(true)} />
        );
      case "inbox":
      default:
        return <Inbox />;
    }
  };

  /* First run: no credentials yet — go straight to the connect form, unless
   * the operator opened the admin (login / provisioning) screen. */
  if (!mailbox) {
    return (
      <AppContext.Provider value={ctx}>
        <div className="app-shell app-shell--connect">
          <main className="main-content main-content--full">
            {page === "admin" ? (
              adminAuthed ? (
                <AdminDashboard onLoggedOut={() => setAdminAuthed(false)} />
              ) : (
                <AdminLogin onSuccess={() => setAdminAuthed(true)} />
              )
            ) : (
              <Settings />
            )}
          </main>
          <Toasts toasts={toasts} onDismiss={dismissToast} />
        </div>
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={ctx}>
      <div className="app-shell">
        <aside id="app-sidebar" className={`sidebar${sidebarOpen ? " open" : ""}`} aria-label="Mailbox navigation">
          <div className="brand">
            <svg className="brand-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2.5" y="5" width="19" height="14" rx="3.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="m3.5 8 8.5 5.5L20.5 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="brand-copy">
              <strong>remail</strong>
              <span title={mailbox.baseUrl}>{host}</span>
            </span>
          </div>

          <button className="button button-primary compose-button" type="button" onClick={() => setPage("compose")}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            </svg>
            <span>Compose</span>
            <kbd className="compose-key" aria-hidden="true">C</kbd>
          </button>

          <nav className="nav-list" aria-label="Views">
            {NAV.map((item, index) => {
              const active = activeNav === item.page;
              return (
                <button
                  key={item.page}
                  ref={index === 0 ? firstNavRef : undefined}
                  type="button"
                  className={`nav-item${active ? " active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setPage(item.page)}
                >
                  <span className="nav-icon" aria-hidden="true">
                    {NAV_ICONS[item.page]}
                  </span>
                  <span>{item.label}</span>
                  {item.page === "inbox" && unreadCount > 0 && (
                    <span className="nav-badge" aria-label={`${unreadCount} belum dibaca`}>
                      {unreadCount}
                    </span>
                  )}
                  {item.shortcut && (
                    <kbd className="nav-key" aria-hidden="true">
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              className={`nav-item${activeNav === "settings" ? " active" : ""}`}
              aria-current={activeNav === "settings" ? "page" : undefined}
              onClick={() => setPage("settings")}
            >
              <span className="nav-icon" aria-hidden="true">
                <SettingsIcon />
              </span>
              <span>Settings</span>
            </button>
            <button
              type="button"
              className={`nav-item${activeNav === "admin" ? " active" : ""}`}
              aria-current={activeNav === "admin" ? "page" : undefined}
              onClick={() => setPage("admin")}
            >
              <span className="nav-icon" aria-hidden="true">
                <AdminIcon />
              </span>
              <span>Admin</span>
            </button>
          </nav>

          <div className="sidebar-footer">
            <div className="segmented-control" role="group" aria-label="Color theme">
              {THEMES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`segment-btn${theme === option.id ? " active" : ""}`}
                  aria-pressed={theme === option.id}
                  onClick={() => setTheme(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="server-status" title={mailbox.baseUrl}>
              <span className={`status-dot ${health}`} aria-hidden="true" />
              <span>{healthLabel}</span>
            </div>
          </div>
        </aside>

        {sidebarOpen && (
                  <button
                    className="sidebar-scrim"
                    type="button"
                    aria-label="Close navigation"
                    onClick={() => setSidebarOpen(false)}
                  />
                )}

                {page !== "read" && page !== "sent-detail" && (
                  <header className="mobile-topbar">
                    <button
                      ref={hamburgerRef}
                      className="icon-button"
                      type="button"
                      aria-label="Open navigation"
                      aria-expanded={sidebarOpen}
                      aria-controls="app-sidebar"
                      onClick={() => {
                        shouldRestoreFocus.current = true;
                        setSidebarOpen(true);
                      }}
                    >
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    </button>
                    <span className="mobile-title">{activeNav === "inbox" ? "Inbox" : activeNav === "sent" ? "Sent" : activeNav === "compose" ? "Compose" : activeNav === "admin" ? "Admin" : "Settings"}</span>
                    <button className="icon-button" type="button" aria-label="Compose message" onClick={() => setPage("compose")}>
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      </svg>
                    </button>
                  </header>
                )}

                <main className={`main-content${page === "read" || page === "sent-detail" ? " main-content--reader" : ""}`}>{renderPage()}</main>

        <nav className="mobile-nav" aria-label="Primary">
          {(["inbox", "sent", "compose", "settings"] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={`mobile-nav-item${activeNav === item ? " active" : ""}`}
              aria-current={activeNav === item ? "page" : undefined}
              onClick={() => setPage(item)}
            >
              {NAV_ICONS[item]}
              <span>{item === "inbox" ? "Inbox" : item === "sent" ? "Sent" : item === "compose" ? "Write" : "Settings"}</span>
            </button>
          ))}
        </nav>

        <Toasts toasts={toasts} onDismiss={dismissToast} />
      </div>
    </AppContext.Provider>
  );
}

export default App;
