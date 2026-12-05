export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty">
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
        <circle cx="28" cy="28" r="24" fill="var(--brand-soft)" />
        <path d="M16 30h24l-2 9a3 3 0 0 1-3 2H21a3 3 0 0 1-3-2z" fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx="24" cy="22" r="1.8" fill="var(--brand)" /><circle cx="32" cy="22" r="1.8" fill="var(--brand)" />
        <path d="M24.5 26.5q3.5 2.5 7 0" fill="none" stroke="var(--brand)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <div>{children}</div>
    </div>
  );
}
