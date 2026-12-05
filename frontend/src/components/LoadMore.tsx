"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Client-side paging: show `initial` items, reveal `step` more per page. */
export function usePaged<T>(items: T[], initial = 8, step = 10) {
  const [limit, setLimit] = useState(initial);
  const [loading, setLoading] = useState(false);
  const more = useCallback(() => {
    if (loading) return;
    setLoading(true);
    // brief tick so the skeleton shows and the main thread stays responsive
    setTimeout(() => { setLimit((l) => l + step); setLoading(false); }, 250);
  }, [loading, step]);
  return { visible: items.slice(0, limit), hasMore: items.length > limit, rest: items.length - limit, loading, more };
}

/** Sentinel that auto-loads on scroll (IntersectionObserver) with a button fallback. */
export function LoadMore({ hasMore, loading, rest, onMore }: { hasMore: boolean; loading: boolean; rest: number; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) onMore(); }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, onMore]);
  if (!hasMore) return null;
  return (
    <div ref={ref} className="stack" style={{ gap: 8, marginTop: 8 }}>
      {loading ? (
        <><div className="skeleton skel-row" aria-label="Memuat" /><div className="skeleton skel-row" /></>
      ) : (
        <button type="button" className="btn btn-ghost small" onClick={onMore}>Muat lagi ({rest})</button>
      )}
    </div>
  );
}
