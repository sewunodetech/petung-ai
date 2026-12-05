"use client";

const DEV_MODE_KEY = "petung.dev.mode.v1";
const DEV_LOGS_KEY = "petung.dev.logs.v1";
const CHANGE_EVENT = "petung:dev-log-change";
const MAX_LOGS = 100;

export type DevLogStage = "transcribe" | "ai";
export type DevLogStatus = "ok" | "ignored" | "dropped" | "fallback" | "error";

export interface DevLogEntry {
  id: string;
  at: string;
  stage: DevLogStage;
  screen?: "catat" | "kasir";
  status: DevLogStatus;
  latencyMs?: number;
  provider?: string;
  engine?: string;
  audioBytes?: number;
  avgLogprob?: number;
  noSpeechProb?: number;
  droppedSegments?: number;
  lowConfidence?: boolean;
  transcript?: string;
  droppedText?: string;
  outcome?: string;
  error?: string;
  aiResult?: {
    summary?: string;
    kind?: string;
    paymentMethod?: string;
    duplicateOfId?: string;
    items?: Array<{ menuId?: string; name: string; qty: number; price: number }>;
    unmatched?: string[];
    total?: number;
    transactionCount?: number;
  };
}

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function isDevMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("debug") === "1") return true;
    return localStorage.getItem(DEV_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDevMode(enabled: boolean) {
  if (typeof window === "undefined") return;
  try {
    if (enabled) localStorage.setItem(DEV_MODE_KEY, "1");
    else localStorage.removeItem(DEV_MODE_KEY);
  } catch {}
  emit();
}

export function getDevLogs(): DevLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(DEV_LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DevLogEntry[]).slice(0, MAX_LOGS) : [];
  } catch {
    return [];
  }
}

export function appendDevLog(entry: Omit<DevLogEntry, "id" | "at">) {
  if (typeof window === "undefined" || !isDevMode()) return;
  const full: DevLogEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  const next = [full, ...getDevLogs()].slice(0, MAX_LOGS);
  try {
    localStorage.setItem(DEV_LOGS_KEY, JSON.stringify(next));
  } catch {}
  emit();
}

export function clearDevLogs() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(DEV_LOGS_KEY);
  } catch {}
  emit();
}

export function subscribeDevLog(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
