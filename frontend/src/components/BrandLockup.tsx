/**
 * Brand lockup: the app icon plus a lowercase "sebut" wordmark drawn as text.
 * Size is controlled by the parent's font-size (see `.brand-lockup` in globals.css).
 */
export function BrandLockup({ className = "" }: { className?: string }) {
  return (
    <span className={`brand-lockup ${className}`.trim()} role="img" aria-label="Sebut">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="brand-lockup__icon" src="/icon.svg" alt="" aria-hidden="true" />
      <span className="brand-lockup__word" aria-hidden="true">sebut</span>
    </span>
  );
}
