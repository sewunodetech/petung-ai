import type { RecognizerStats } from "./continuous-recognition";

export interface VadDebugStats { engine: string; provider: string; level: number; utterances: number; pending: number; lastUpload: string; lastLatencyMs: number | null }
export interface VoiceDebugState { lines: string[]; stats: RecognizerStats | null; vad: VadDebugStats | null }

const MAX = 40;
let state: VoiceDebugState = { lines: [], stats: null, vad: null };
const listeners = new Set<() => void>();

export function voiceDebugEnabled() {
  if (typeof window === "undefined") return false;
  try { return new URLSearchParams(window.location.search).get("debug") === "1"; } catch { return false; }
}

export function recordVoiceDebug(event: string, stats?: RecognizerStats) {
  const time = new Date().toISOString().slice(11, 23);
  state = { ...state, lines: [`${time} ${event}`, ...state.lines].slice(0, MAX), stats: stats ?? state.stats };
  listeners.forEach((listener) => listener());
}

export function getVoiceDebug() { return state; }

export function subscribeVoiceDebug(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function logVoiceDebug(event: string) { recordVoiceDebug(event); }

const VAD_EMPTY: VadDebugStats = { engine: "", provider: "", level: 0, utterances: 0, pending: 0, lastUpload: "", lastLatencyMs: null };

/** Level updates arrive ~20×/s; only notify when the overlay could show a change. */
export function updateVadDebug(patch: Partial<VadDebugStats>) {
  const prev = state.vad ?? VAD_EMPTY;
  const next = { ...prev, ...patch };
  if (patch.level !== undefined) next.level = Math.round(patch.level * 1000) / 1000;
  if (Object.keys(next).every((key) => next[key as keyof VadDebugStats] === prev[key as keyof VadDebugStats])) return;
  state = { ...state, vad: next };
  listeners.forEach((listener) => listener());
}
