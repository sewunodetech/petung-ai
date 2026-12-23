import type { CSSProperties } from "react";

/**
 * Brand lockup: the app icon plus a lowercase "sebut" wordmark drawn as text.
 * Size is controlled by the parent's font-size (see `.brand-lockup` in globals.css).
 */
export function BrandLockup({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <span className={`brand-lockup ${className}`.trim()} style={style} role="img" aria-label="Sebut AI">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="brand-lockup__icon" src="/icon.svg" alt="" aria-hidden="true" />
      <span className="brand-lockup__word" aria-hidden="true">sebut</span>
    </span>
  );
}
