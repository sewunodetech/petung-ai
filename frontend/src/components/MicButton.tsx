"use client";

export function MicButton({ on, busy, big, onClick, label }: { on: boolean; busy?: boolean; big?: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" className={`mic ${on ? "on" : ""} ${big ? "big" : ""}`} onClick={onClick} aria-pressed={on} aria-label={label} disabled={busy}>
      {busy ? (
        <span className="spinner" style={{ borderTopColor: "#fff" }} />
      ) : on ? (
        <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
      ) : (
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      )}
    </button>
  );
}
