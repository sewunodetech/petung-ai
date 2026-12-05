"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getVoiceDebug, subscribeVoiceDebug, voiceDebugEnabled } from "@/lib/voice-debug";

const EMPTY = { lines: [], stats: null };

/** Hidden diagnostics for real-device voice issues. Enable with ?debug=1. */
export function VoiceDebugOverlay() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => setEnabled(voiceDebugEnabled()), []);
  const state = useSyncExternalStore(subscribeVoiceDebug, getVoiceDebug, () => EMPTY);
  if (!enabled) return null;
  const s = state.stats;
  return (
    <div role="log" aria-label="Voice debug" style={{
      position: "fixed", left: 8, right: 8, bottom: 8, maxHeight: "40vh", overflow: "auto", zIndex: 9999,
      background: "rgba(0,0,0,.85)", color: "#9f9", font: "11px/1.35 ui-monospace,monospace", padding: 8, borderRadius: 8,
    }}>
      <div style={{ color: "#fff" }}>
        {typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 90) : ""}
      </div>
      <div style={{ color: "#ff9" }}>
        sessions {s?.sessions ?? 0} · restarts {s?.restarts ?? 0} · results {s?.results ?? 0} · errors {s?.errors ?? 0} · watchdog {s?.watchdogs ?? 0}
      </div>
      {state.lines.map((line, index) => <div key={`${index}-${line}`}>{line}</div>)}
    </div>
  );
}
