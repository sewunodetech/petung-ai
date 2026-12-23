export const outcomes = {
  transcribed: "Terbaca", filtered: "Disaring", ignored: "Diabaikan", failed: "Gagal",
  pending: "Perlu dicek", confirmed: "Tercatat", duplicate: "Konfirmasi ulang",
} as const;
export type VoiceEvent = {
  id: string;
  stage: "stt" | "batch";
  status: keyof typeof outcomes;
  raw?: string;
  transcript?: string;
  reason?: string;
  provider?: string;
  vad?: string;
  latencyMs?: number;
  durationMs?: number;
  cut?: string;
  interpretation?: string;
  summary?: string;
  clips?: string[];
};
export type HistoryEntry = VoiceEvent & { createdAt: number; correction: string };

const PREF = "petung.voice.history.enabled.v1";
const DEVICE = "petung.voice.history.key.v1";
const clipIds = new WeakMap<Blob, string>();
export function eventId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}
export function voiceClipId(audio: Blob) {
  let id = clipIds.get(audio);
  if (!id) {
    id = eventId();
    clipIds.set(audio, id);
  }
  return id;
}
export function historyEnabled() {
  try { return localStorage.getItem(PREF) === "1"; } catch { return false; }
}
export function enableHistory(enable: boolean) {
  if (enable && !localStorage.getItem(DEVICE)) {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE, key);
  }
  localStorage.setItem(PREF, enable ? "1" : "0");
}

export async function historyRequest(method: string, body?: object, cursor = 0) {
  const key = localStorage.getItem(DEVICE);
  if (!key) throw new Error("Aktifkan riwayat di perangkat ini dulu.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch("/api/v1/voice-events" + (cursor ? "?before=" + cursor : ""), {
      method, signal: controller.signal, cache: "no-store", redirect: "error",
      headers: { "X-Voice-Key": key, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error("Riwayat suara tidak tersedia.");
    return await res.json() as { events: HistoryEntry[]; next?: number; correction?: string };
  } finally { clearTimeout(timeout); }
}

// History failures must never retry a paid STT call or block a sale.
let writes = Promise.resolve();
let queued = 0;
export function logVoiceEvent(event: VoiceEvent) {
  if (!historyEnabled()) return;
  if (queued >= 30) {
    window.dispatchEvent(new Event("voice-history-error"));
    return;
  }
  queued++;
  writes = writes.then(async () => {
    if (!historyEnabled()) return;
    await historyRequest("POST", event);
    window.dispatchEvent(new Event("voice-history-change"));
  }).catch(() => { window.dispatchEvent(new Event("voice-history-error")); })
    .finally(() => { queued--; });
}
export async function clearHistory() {
  enableHistory(false);
  await writes;
  if (!localStorage.getItem(DEVICE)) return;
  await historyRequest("DELETE");
  localStorage.removeItem(DEVICE);
}
