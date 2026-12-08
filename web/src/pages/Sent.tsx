import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../App.js";
import { listOutbound } from "../lib/api.js";
import { formatRelative } from "../lib/format.js";
import type { OutboundListItem } from "../lib/types.js";

const STATUSES = ["all", "pending", "sent", "failed", "bounced"] as const;
type Status = (typeof STATUSES)[number];

function previewText(row: OutboundListItem): string {
  if (row.error) return row.error;
  if (row.status === "sent") return "Delivered to recipient";
  if (row.status === "pending") return "Waiting in delivery queue";
  if (row.status === "bounced") return "Message bounced";
  return "Delivery failed";
}

export function Sent() {
  const { mailbox, setPage, openOutbound } = useApp();
  const [rows, setRows] = useState<OutboundListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<Status>("all");
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const hasLoaded = useRef(false);

  useEffect(() => {
    if (!mailbox) return;
    let cancelled = false;

    async function load(m: NonNullable<typeof mailbox>) {
      try {
        setError(null);
        if (hasLoaded.current) setRefreshing(true);
        else setLoading(true);
        const data = await listOutbound(m, 100);
        if (cancelled) return;
        setRows(data);
        hasLoaded.current = true;
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Tidak dapat memuat pesan terkirim.");
      } finally {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    void load(mailbox);
    return () => {
      cancelled = true;
    };
  }, [mailbox, refreshIndex]);

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return rows
      .filter((row) => statusFilter === "all" || row.status === statusFilter)
      .filter((row) => {
        if (!search) return true;
        return (
          row.subject?.toLowerCase().includes(search) ||
          row.fromAddr.toLowerCase().includes(search) ||
          row.to.some((t) => t.toLowerCase().includes(search)) ||
          row.error?.toLowerCase().includes(search)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [rows, query, statusFilter]);

  useEffect(() => {
    setActiveIndex((current) => (current >= visible.length ? visible.length - 1 : current));
  }, [visible.length]);

  function focusRow(index: number) {
    if (!visible.length) return;
    const next = Math.max(0, Math.min(index, visible.length - 1));
    setActiveIndex(next);
    const node = listRef.current?.querySelector<HTMLButtonElement>(`[data-row-index="${next}"]`);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "nearest" });
  }

  useEffect(() => {
    function handler(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (event.key === "/" && !isTyping) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "Escape" && target === searchRef.current) {
        if (query) setQuery("");
        else searchRef.current?.blur();
        return;
      }
      if (isTyping) return;
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        focusRow(activeIndex + 1);
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        focusRow(activeIndex < 0 ? 0 : activeIndex - 1);
      } else if (event.key === "Enter" && activeIndex >= 0 && visible[activeIndex]) {
        event.preventDefault();
        openOutbound(visible[activeIndex]!.id);
      } else if (event.key === "c") {
        event.preventDefault();
        setPage("compose");
      } else if (event.key === "r" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setRefreshIndex((value) => value + 1);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  if (loading) {
    return (
      <section className="mail-view" aria-labelledby="sent-title" aria-busy="true">
        <header className="page-header">
          <div>
            <p className="eyebrow">Your mail</p>
            <h2 id="sent-title" className="page-title">
              Sent
            </h2>
          </div>
        </header>
        <div className="message-list" aria-label="Loading sent messages">
          {[0, 1, 2, 3, 4].map((item) => (
            <div className="message-skeleton" key={item}>
              <span className="skeleton skeleton-avatar" />
              <div className="skeleton-copy">
                <span className="skeleton skeleton-line short" />
                <span className="skeleton skeleton-line medium" />
                <span className="skeleton skeleton-line long" />
              </div>
            </div>
          ))}
        </div>
        <span className="sr-only">Loading sent messages…</span>
      </section>
    );
  }

  return (
    <section className="mail-view" aria-labelledby="sent-title">
      <header className="page-header">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Your mail</p>
            <h2 id="sent-title" className="page-title">
              Sent <span className="count">{rows.length}</span>
            </h2>
          </div>
        </div>
        <div className="heading-actions">
          <button
            className="icon-button"
            type="button"
            onClick={() => setRefreshIndex((v) => v + 1)}
            aria-label="Refresh sent items"
            title="Refresh (R)"
            disabled={refreshing}
          >
            <svg
              className={refreshing ? "spinner-bare" : undefined}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button className="button button-primary" type="button" onClick={() => setPage("compose")}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 5v14M5 12h14"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
            Compose
          </button>
        </div>
      </header>

      <div className="inbox-toolbar">
        <div className="search-box">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
            <path d="m16 16 4.4 4.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
          <input
            ref={searchRef}
            type="search"
            aria-label="Search sent messages"
            placeholder="Search sent"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              className="clear-search"
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M18 6 6 18M6 6l12 12"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
        </div>
        <div className="filter-tabs" role="tablist" aria-label="Status filter">
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={statusFilter === s}
              className={statusFilter === s ? "filter-tab active" : "filter-tab"}
              onClick={() => {
                setStatusFilter(s);
                setActiveIndex(-1);
              }}
            >
              {s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span className="flex-1">{error}</span>
          <button
            className="button button-secondary button-small"
            type="button"
            onClick={() => setRefreshIndex((v) => v + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {!error && visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-illustration" aria-hidden="true">
            <svg width="56" height="56" viewBox="0 0 32 32" fill="none">
              <rect x="4" y="7" width="24" height="18" rx="4" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="m5 10 11 8 11-8"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h3>
            {query
              ? "No matching messages"
              : statusFilter !== "all"
                ? `No ${statusFilter} messages`
                : "Nothing sent yet"}
          </h3>
          <p>{query ? "Try a different search term." : "Your sent messages will appear here."}</p>
          {!query && (
            <button className="button button-secondary" type="button" onClick={() => setPage("compose")}>
              Write a message
            </button>
          )}
        </div>
      ) : (
        <ul className="message-list" role="list" aria-label="Sent messages" ref={listRef}>
          {visible.map((row, index) => {
            const time = row.createdAt;
            return (
              <li key={row.id}>
                <button
                  type="button"
                  data-row-index={index}
                  className={`message-row outbound${index === activeIndex ? " is-active" : ""}`}
                  onClick={() => openOutbound(row.id)}
                  onFocus={() => setActiveIndex(index)}
                  aria-label={`Sent to ${row.to.join(", ")}: ${row.subject || "no subject"}`}
                >
                  <span className="direction-mark outbound" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M4 12h15m0 0-6-6m6 6-6 6"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <span className="message-copy">
                    <span className="message-topline">
                      <span className="message-sender">{row.to.join(", ")}</span>
                      <time className="message-time" dateTime={time}>
                        {formatRelative(time)}
                      </time>
                    </span>
                    <span className="message-subject-line">
                      <span className="message-subject">{row.subject || "(no subject)"}</span>
                      <span className={`status-pill status-pill--${row.status}`}>{row.status}</span>
                    </span>
                    <span className="message-preview">{previewText(row)}</span>
                  </span>
                  <svg
                    className="message-arrow"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="m9 18 6-6-6-6"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="inbox-footnote">
        Showing {visible.length} of {rows.length} sent messages · <kbd>J</kbd>/<kbd>K</kbd> to move,{" "}
        <kbd>Enter</kbd> to open
      </p>
    </section>
  );
}
