import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../App.js";
import { listMessages, listOutbound, markAllRead } from "../lib/api.js";
import { formatRelative } from "../lib/format.js";
import type { MessageListItem, OutboundListItem } from "../lib/types.js";

type Row =
  | ({ direction: "in" } & MessageListItem)
  | ({ direction: "out" } & OutboundListItem);
type Filter = "all" | "unread" | "in" | "out";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "in", label: "Received" },
  { id: "out", label: "Sent" },
];

function rowTime(row: Row): string {
  return row.direction === "in" ? row.receivedAt : row.createdAt;
}

function rowTimestamp(row: Row): number {
  const value = new Date(rowTime(row)).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function correspondent(row: Row): string {
  if (row.direction === "in") return row.fromName || row.fromAddr || row.envelopeFrom || "Unknown sender";
  return row.to.join(", ") || "No recipient";
}

function preview(row: Row): string {
  if (row.direction === "in") return row.snippet || "No preview available";
  if (row.status === "failed") return row.error || "Delivery failed";
  if (row.status === "bounced") return row.error || "Message bounced";
  return row.status === "sent" ? "Delivered to recipient" : "Queued for delivery";
}

export function Inbox() {
  const { mailbox, setPage, openMessage, openOutbound, unreadCount, setUnreadCount } = useApp();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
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
        const [inbound, outbound] = await Promise.all([listMessages(m, null, 100), listOutbound(m, 100)]);
        if (cancelled) return;
        setRows([
          ...inbound.messages.map((message) => ({ direction: "in" as const, ...message })),
          ...outbound.map((message) => ({ direction: "out" as const, ...message })),
        ]);
        setUnreadCount(inbound.unreadCount);
        hasLoaded.current = true;
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load messages.");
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
  }, [mailbox, refreshIndex, setUnreadCount]);

  const sorted = useMemo(() => [...rows].sort((a, b) => rowTimestamp(b) - rowTimestamp(a)), [rows]);
  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return sorted.filter((row) => {
      if (filter === "unread") {
        if (row.direction !== "in" || !row.unread) return false;
      } else if (filter !== "all" && row.direction !== filter) {
        return false;
      }
      if (!search) return true;
      const haystack =
        row.direction === "in"
          ? [row.subject, row.fromName, row.fromAddr, row.envelopeFrom, row.envelopeTo, row.snippet]
          : [row.subject, row.fromAddr, ...row.to, ...row.cc, row.error];
      return haystack.some((part) => part?.toLowerCase().includes(search));
    });
  }, [filter, query, sorted]);
  const counts = useMemo(
    () => ({
      all: sorted.length,
      unread: sorted.filter((row) => row.direction === "in" && row.unread).length,
      in: sorted.filter((row) => row.direction === "in").length,
      out: sorted.filter((row) => row.direction === "out").length,
    }),
    [sorted]
  );

  const [markingAll, setMarkingAll] = useState(false);
  async function handleMarkAllRead() {
    if (!mailbox) return;
    setMarkingAll(true);
    try {
      await markAllRead(mailbox);
      setRows((current) => current.map((row) => (row.direction === "in" ? { ...row, unread: false } : row)));
      setUnreadCount(0);
    } catch {
      setRefreshIndex((value) => value + 1);
    } finally {
      setMarkingAll(false);
    }
  }

  useEffect(() => {
    setActiveIndex((current) => (current >= visible.length ? visible.length - 1 : current));
  }, [visible.length]);

  function open(row: Row) {
    if (row.direction === "in") openMessage(row.id);
    else openOutbound(row.id);
  }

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
      const isTyping = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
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
        open(visible[activeIndex]!);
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
      <section className="mail-view" aria-labelledby="inbox-title" aria-busy="true">
        <header className="page-header">
          <div className="page-heading">
            <p className="eyebrow">Your mail</p>
            <h2 id="inbox-title" className="page-title">
              Inbox
            </h2>
          </div>
        </header>
        <div className="message-list" aria-label="Loading messages">
          {[0, 1, 2, 3, 4, 5].map((item) => (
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
        <span className="sr-only">Loading messages…</span>
      </section>
    );
  }

  return (
    <section className="mail-view" aria-labelledby="inbox-title">
      <header className="page-header">
        <div className="page-heading">
          <p className="eyebrow">Your mail</p>
          <h2 id="inbox-title" className="page-title">
            Inbox
            <span className="count">{counts.all}</span>
            {counts.unread > 0 && <span className="nav-badge nav-badge--inline">{counts.unread} new</span>}
          </h2>
        </div>
        <div className="heading-actions">
          {counts.unread > 0 && (
            <button
              className="button button-secondary button-small"
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={markingAll}
            >
              {markingAll ? "Marking…" : "Mark all read"}
            </button>
          )}
          <button
            className="icon-button"
            type="button"
            onClick={() => setRefreshIndex((value) => value + 1)}
            aria-label="Reload inbox"
            title="Reload (R)"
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
              <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button className="button button-primary" onClick={() => setPage("compose")} type="button">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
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
            aria-label="Search messages"
            placeholder="Search mail"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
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
                <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
        <div className="filter-tabs" role="tablist" aria-label="Message type">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={filter === item.id ? "filter-tab active" : "filter-tab"}
              onClick={() => {
                setFilter(item.id);
                setActiveIndex(-1);
              }}
            >
              {item.label}
              <span className="filter-count">{counts[item.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span className="flex-1">{error}</span>
          <button className="button button-secondary button-small" type="button" onClick={() => setRefreshIndex((value) => value + 1)}>
            Try again
          </button>
        </div>
      )}

      {!error && visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-illustration" aria-hidden="true">
            <svg width="56" height="56" viewBox="0 0 32 32" fill="none">
              <rect x="4" y="7" width="24" height="18" rx="4" stroke="currentColor" strokeWidth="1.4" />
              <path d="m5 10 11 8 11-8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h3>
            {query
              ? "No matching messages"
              : filter === "unread"
                ? "You're all caught up"
                : filter !== "all"
                  ? `No ${filter === "in" ? "received" : "sent"} messages`
                  : "No mail yet"}
          </h3>
          <p>
            {query
              ? "Try a different search term or clear the filters."
              : filter === "all"
                ? "Anything sent to your domains shows up here."
                : "Nothing in this view yet."}
          </p>
          {!query && filter === "all" && (
            <button className="button button-secondary" type="button" onClick={() => setPage("compose")}>
              Write a message
            </button>
          )}
        </div>
      ) : (
        <ul className="message-list" role="list" aria-label="Messages" ref={listRef}>
          {visible.map((row, index) => {
            const inbound = row.direction === "in";
            const unread = inbound && row.unread;
            const person = correspondent(row);
            const time = rowTime(row);
            return (
              <li key={`${row.direction}-${row.id}`}>
                <button
                  type="button"
                  data-row-index={index}
                  className={`message-row${index === activeIndex ? " is-active" : ""}${unread ? " unread" : ""}`}
                  onClick={() => open(row)}
                  onFocus={() => setActiveIndex(index)}
                  aria-label={`${inbound ? "From" : "To"} ${person}: ${row.subject || "no subject"}${unread ? " (unread)" : ""}`}
                >
                  <span className={`direction-mark ${inbound ? "inbound" : "outbound"}`} aria-hidden="true">
                    {inbound ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                        <path d="M20 12H5m0 0 6-6m-6 6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                        <path d="M4 12h15m0 0-6-6m6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  <span className="message-copy">
                    <span className="message-topline">
                      <span className="message-sender">
                        {unread && <span className="unread-dot" aria-hidden="true" />}
                        {person}
                      </span>
                      <time className="message-time" dateTime={time}>
                        {formatRelative(time)}
                      </time>
                    </span>
                    <span className="message-subject-line">
                      <span className="message-subject">{row.subject || "(no subject)"}</span>
                      {!inbound && <span className={`status-pill status-pill--${row.status}`}>{row.status}</span>}
                    </span>
                    <span className="message-preview">{preview(row)}</span>
                  </span>
                  <svg className="message-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="m9 18 6-6-6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="inbox-footnote">
        Showing {visible.length} of {sorted.length} messages · <kbd>J</kbd>/<kbd>K</kbd> to move, <kbd>Enter</kbd> to open
      </p>
    </section>
  );
}
