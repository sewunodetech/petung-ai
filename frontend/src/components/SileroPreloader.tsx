"use client";

import { useEffect } from "react";
import { prepareSilero } from "@/lib/silero-download";

const SILERO_KEY = "petung.voice.silero.v1";

/** Silently preloads and caches Silero VAD assets once in the background when the app opens. */
export function SileroPreloader() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof Worker === "undefined" || typeof WebAssembly === "undefined") return;
    try {
      if (localStorage.getItem(SILERO_KEY) === "0") return;
    } catch {}
    const start = () => { void prepareSilero(() => {}).catch(() => {}); };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void });
    if (typeof idle.requestIdleCallback === "function") {
      const id = idle.requestIdleCallback(start, { timeout: 2500 });
      return () => idle.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(start, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  return null;
}
