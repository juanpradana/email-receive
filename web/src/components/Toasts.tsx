import type { Toast } from "../lib/types.js";

const ICONS: Record<Toast["type"], JSX.Element> = {
  success: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6"/><path d="m8 12.5 2.5 2.5L16 9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
  ),
  error: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6"/><path d="M12 7.5v5.5m0 3.2v.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
  ),
  warning: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.8 21 19.5H3L12 3.8Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M12 9.5v4m0 2.6v.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
  ),
  info: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6"/><path d="M12 11v5.5m0-8.2v.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
  ),
};

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toast-region" role="region" aria-label="Notifications">
      <div aria-live="polite" aria-atomic="false" className="toast-container">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
            <span className={`toast-icon icon-${toast.type}`} aria-hidden="true">{ICONS[toast.type]}</span>
            <div className="toast-content">
              <p className="toast-title">{toast.title}</p>
              {toast.message && <p className="toast-message">{toast.message}</p>}
            </div>
            <button className="toast-close" type="button" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
