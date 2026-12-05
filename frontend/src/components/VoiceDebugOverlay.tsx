"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isDevMode, subscribeDevLog } from "@/lib/dev-log";
import { getVoiceDebug, subscribeVoiceDebug } from "@/lib/voice-debug";

const EMPTY = { lines: [], stats: null, vad: null };

/** Shown only when Dev Mode is enabled in Settings (or ?debug=1), keeping cashier UI clean. */
export function VoiceDebugOverlay() {
  const [devMode, setDevMode] = useState(false);
  const [open, setOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const sync = () => setDevMode(isDevMode());
    sync();
    return subscribeDevLog(sync);
  }, []);

  const state = useSyncExternalStore(subscribeVoiceDebug, getVoiceDebug, () => EMPTY);
  if (!devMode) return null;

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
    <div className="dev-bar-wrap">
      <div className="dev-bar">
        <button
          type="button"
          className={`dev-chip ${open ? "on" : ""}`}
          aria-expanded={open}
          aria-controls="voice-diagnostics"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="dev-chip-dot" aria-hidden />
          {open ? "Tutup diagnostik" : "Diagnostik"}
        </button>
        <Link className="dev-chip dev-chip-accent" href="/settings#dev-logs">Log AI</Link>
      </div>
      {open && (
        <section id="voice-diagnostics" className="card stack dev-panel" aria-label="Diagnostik suara">
          <div className="small muted">Mulai mic dan bicara, lalu salin log atau lihat detail Transcribe & AI di Pengaturan.</div>
          <textarea className="field" aria-label="Log diagnostik suara" readOnly value={report} rows={8}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12, resize: "vertical" }} />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-soft compact-btn" onClick={copy}>Salin log</button>
            {copyStatus && <div className="small muted" role="status">{copyStatus}</div>}
          </div>
        </section>
      )}
    </div>
  );
}
