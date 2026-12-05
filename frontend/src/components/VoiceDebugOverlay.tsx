"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getVoiceDebug, subscribeVoiceDebug, voiceDebugEnabled } from "@/lib/voice-debug";

const EMPTY = { lines: [], stats: null, vad: null };

/** Inline diagnostics are accessible on phones without a console or URL edits. */
export function VoiceDebugOverlay() {
  const [enabled, setEnabled] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => setEnabled(voiceDebugEnabled()), []);
  const state = useSyncExternalStore(subscribeVoiceDebug, getVoiceDebug, () => EMPTY);
  const stats = state.stats;
  const report = [
    typeof navigator === "undefined" ? "" : navigator.userAgent,
    `secure=${typeof window !== "undefined" && window.isSecureContext} online=${typeof navigator !== "undefined" && navigator.onLine}`,
    ...(state.vad ? [`engine ${state.vad.engine} · provider ${state.vad.provider || "-"} · level ${state.vad.level.toFixed(3)} · utterances ${state.vad.utterances} · uploads pending ${state.vad.pending} · last ${state.vad.lastUpload || "-"}${state.vad.lastLatencyMs !== null ? ` ${state.vad.lastLatencyMs}ms` : ""}`] : []),
    `sessions ${stats?.sessions ?? 0} · restarts ${stats?.restarts ?? 0} · results ${stats?.results ?? 0} · errors ${stats?.errors ?? 0} · watchdog ${stats?.watchdogs ?? 0}`,
    ...state.lines,
  ].join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus("Log disalin");
    } catch {
      setCopyStatus("Tekan lama teks log di bawah untuk menyalinnya.");
    }
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <button type="button" className="btn btn-ghost small" aria-expanded={enabled} aria-controls="voice-diagnostics" onClick={() => setEnabled((value) => !value)}>
        {enabled ? "Tutup diagnostik suara" : "Diagnostik suara"}
      </button>
      {enabled && (
        <section id="voice-diagnostics" className="stack" aria-label="Diagnostik suara" style={{ gap: 8 }}>
          <div className="small muted">Mulai mic dan bicara, lalu salin log untuk memeriksa pengenalan suara.</div>
          <textarea className="field" aria-label="Log diagnostik suara" readOnly value={report} rows={8}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12, resize: "vertical" }} />
          <button type="button" className="btn btn-soft" onClick={copy}>Salin log</button>
          {copyStatus && <div className="small" role="status">{copyStatus}</div>}
        </section>
      )}
    </div>
  );
}
