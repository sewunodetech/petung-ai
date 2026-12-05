import type { RecognizerStats } from "./continuous-recognition";

export interface VoiceDebugState { lines: string[]; stats: RecognizerStats | null }

const MAX = 40;
let state: VoiceDebugState = { lines: [], stats: null };
const listeners = new Set<() => void>();

export function voiceDebugEnabled() {
  if (typeof window === "undefined") return false;
  try { return new URLSearchParams(window.location.search).get("debug") === "1"; } catch { return false; }
}

export function recordVoiceDebug(event: string, stats?: RecognizerStats) {
  const time = new Date().toISOString().slice(11, 23);
  state = { lines: [`${time} ${event}`, ...state.lines].slice(0, MAX), stats: stats ?? state.stats };
  listeners.forEach((listener) => listener());
}

export function getVoiceDebug() { return state; }

export function subscribeVoiceDebug(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function logVoiceDebug(event: string) { recordVoiceDebug(event); }
