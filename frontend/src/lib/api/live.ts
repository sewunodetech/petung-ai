import { appendDevLog } from "../dev-log";
import { validateOwnerBatchResult } from "../voice-batches";
import type { PetungApi } from "./types";

const BASE = (process.env.NEXT_PUBLIC_API_URL || "/api").replace(/\/$/, "");

async function fetchJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(typeof body?.error === "string" ? body.error : `API ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const req = <T>(path: string, init?: RequestInit) => fetchJSON<T>(`${BASE}${path}`, init);

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const upload = (field: string, blob: Blob, name: string): RequestInit => {
  const fd = new FormData();
  fd.append(field, blob, name);
  return { method: "POST", body: fd };
};

const qs = (p: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();
  return s ? `?${s}` : "";
};

export interface TranscribeError extends Error { status?: number; retryAfterMs?: number }

/** Full transcribe endpoint; a value without a scheme gets https://. */
export function transcribeUrl(raw = process.env.NEXT_PUBLIC_TRANSCRIBE_URL) {
  const value = raw?.trim();
  if (!value) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, "")}`;
}

function audioName(type: string) {
  if (type.includes("mp4") || type.includes("aac")) return "audio.m4a";
  if (type.includes("ogg")) return "audio.ogg";
  if (type.includes("wav")) return "audio.wav";
  return "audio.webm";
}

export const liveApi: PetungApi = {
  getMenu: (options) => req(`/v1/menu${qs({ includeArchived: options?.includeArchived ? "1" : undefined })}`),
  saveMenu: (items) => req("/v1/menu", json({ items }, "PUT")),
  transcribe: async (audio, options) => {
    if (!audio.size || audio.size > 8 * 1024 * 1024) throw new Error("Rekaman harus berisi audio maksimal 8 MiB.");
    const started = Date.now();
    const fd = new FormData();
    fd.append("audio", audio, audioName(audio.type));
    if (options?.hint?.trim()) fd.append("prompt", options.hint.trim().slice(0, 600));
    let res: Response;
    try {
      res = await fetch(`${BASE}/v1/transcribe`, { method: "POST", body: fd, signal: AbortSignal.timeout(120000) });
    } catch (cause) {
      appendDevLog({
        stage: "transcribe",
        status: "error",
        latencyMs: Date.now() - started,
        audioBytes: audio.size,
        error: (cause as Error).message || "Koneksi transkripsi gagal",
        outcome: "Gagal menghubungi endpoint transkripsi",
      });
      throw cause;
    }
    const latencyMs = Date.now() - started;
    const body = await res.json().catch(() => null) as {
      text?: unknown;
      dropped?: string;
      lowConfidence?: boolean;
      avgLogprob?: number;
      noSpeechProb?: number;
      droppedSegments?: number;
      language?: string;
      provider?: string;
      fallback?: boolean;
      error?: string;
    } | null;
    if (!res.ok) {
      const error = new Error(typeof body?.error === "string" ? body.error : `API ${res.status}`) as TranscribeError;
      error.status = res.status;
      const retryAfter = Number(res.headers.get("retry-after"));
      if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterMs = Math.min(retryAfter, 60) * 1000;
      appendDevLog({
        stage: "transcribe",
        status: "error",
        latencyMs,
        provider: body?.provider,
        audioBytes: audio.size,
        error: `HTTP ${res.status}: ${error.message}`,
        outcome: "Server transkripsi mengembalikan error",
      });
      throw error;
    }
    if (typeof body?.text !== "string" || !body.text.trim()) {
      appendDevLog({
        stage: "transcribe",
        status: "dropped",
        latencyMs,
        provider: body?.provider,
        audioBytes: audio.size,
        avgLogprob: body?.avgLogprob,
        noSpeechProb: body?.noSpeechProb,
        droppedSegments: body?.droppedSegments,
        droppedText: body?.dropped,
        outcome: body?.droppedSegments
          ? `Dibuang filter musik/bising (${body.droppedSegments} segmen)`
          : body?.dropped
            ? `Dibuang filter halusinasi: "${body.dropped}"`
            : "Suara kosong / tidak terdeteksi",
      });
      throw new Error("Suara tidak terdeteksi.");
    }
    appendDevLog({
      stage: "transcribe",
      status: body.lowConfidence ? "fallback" : "ok",
      latencyMs,
      provider: body.fallback ? `${body.provider ?? "server"} (fallback)` : body.provider,
      audioBytes: audio.size,
      avgLogprob: body.avgLogprob,
      noSpeechProb: body.noSpeechProb,
      droppedSegments: body.droppedSegments,
      lowConfidence: body.lowConfidence,
      transcript: body.text,
      outcome: body.lowConfidence
        ? "Transkrip suara berisik (akurasi rendah → masuk Perlu dicek)"
        : "Transkrip diterima",
    });
    return {
      text: body.text,
      language: body.language ?? "id-ID",
      provider: body.provider,
      fallback: body.fallback,
      lowConfidence: body.lowConfidence,
      avgLogprob: body.avgLogprob,
      noSpeechProb: body.noSpeechProb,
      droppedSegments: body.droppedSegments,
    };
  },
  parseOrder: (text, context) => req("/v1/orders/parse", json({ text, context })),
  summarizeOwnerBatch: async (input) => validateOwnerBatchResult(
    await req("/v1/owner/batches/summarize", json(input)), input.batchId, input.catalog,
  ),
  parseReceipt: (image) => req("/v1/receipts/parse", upload("image", image, "struk.jpg")),
  listTransactions: (p = {}) => req(`/v1/transactions${qs({ from: p.from, to: p.to, type: p.type, types: p.types?.join(","), limit: p.limit?.toString() })}`),
  createTransaction: (tx) => req("/v1/transactions", json(tx)),
  updateTransaction: (id, patch) => req(`/v1/transactions/${id}`, json(patch, "PATCH")),
  deleteTransaction: (id) => req(`/v1/transactions/${id}`, { method: "DELETE" }),
  getSummary: (range) => req(`/v1/summary${qs({ range })}`),
};
