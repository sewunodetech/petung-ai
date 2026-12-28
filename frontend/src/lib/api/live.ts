import type { VoiceSaveResult } from "./voice-submission";
import { appendDevLog } from "../dev-log";
import { audioDatasetEnabled } from "../stt-audio-dataset";
import { voiceClipId } from "../voice-events";
import { validateOwnerBatchResult } from "../voice-batches";
import type { PetungApi, Store } from "./types";
import { VOUCHER_REQUIRED_MESSAGE, ensureFeatureAccess } from "../voucher-gate";

const BASE = (process.env.NEXT_PUBLIC_API_URL || "/api").replace(/\/$/, "");

async function fetchJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.assign(`/login?next=${next}`);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(typeof body?.error === "string" ? body.error : `API ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const req = <T>(path: string, init?: RequestInit) => fetchJSON<T>(`${BASE}${path}`, init);

async function requireFeatureAccess() {
  if (!(await ensureFeatureAccess())) throw new Error(VOUCHER_REQUIRED_MESSAGE);
}

// Lightweight native in-memory GET cache + in-flight deduplication (browser only).
// Invalidated immediately on any write so tab switches feel instant without stale mutations.
const readCache = new Map<string, { value: unknown; expiresAt: number }>();
const inflight = new Map<string, Promise<unknown>>();

function cachedGet<T>(path: string, ttlMs: number): Promise<T> {
  if (typeof window === "undefined") return req<T>(path);
  const now = Date.now();
  const hit = readCache.get(path);
  if (hit && hit.expiresAt > now) return Promise.resolve(hit.value as T);
  const existing = inflight.get(path);
  if (existing) return existing as Promise<T>;
  const pending = req<T>(path).then((value) => {
    readCache.set(path, { value, expiresAt: Date.now() + ttlMs });
    return value;
  }).finally(() => {
    inflight.delete(path);
  });
  inflight.set(path, pending);
  return pending;
}

function invalidateReads(prefix?: string) {
  if (!prefix) { readCache.clear(); return; }
  for (const key of readCache.keys()) {
    if (key.startsWith(prefix)) readCache.delete(key);
  }
}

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
  getMenu: (options) => cachedGet(`/v1/menu${qs({ includeArchived: options?.includeArchived ? "1" : undefined })}`, 30_000),
  saveMenu: async (items) => {
    await requireFeatureAccess();
    const res = await req<ReturnType<PetungApi["saveMenu"]> extends Promise<infer U> ? U : never>("/v1/menu", json({ items }, "PUT"));
    invalidateReads("/v1/menu");
    return res;
  },
  getProfile: () => req("/v1/settings/profile"),
  listStores: () => cachedGet("/v1/stores", 30_000),
  createStore: async (input) => { await requireFeatureAccess(); const r = await req<Store>("/v1/stores", json(input)); invalidateReads("/v1/stores"); return r; },
  updateStore: async (id, input) => { await requireFeatureAccess(); const r = await req<Store>(`/v1/stores/${encodeURIComponent(id)}`, json(input, "PATCH")); invalidateReads("/v1/stores"); return r; },
  saveProfile: (profile) => req("/v1/settings/profile", json(profile, "PUT")),
  transcribe: async (audio, options) => {
    if (!audio.size || audio.size > 8 * 1024 * 1024) throw new Error("Rekaman harus berisi audio maksimal 8 MiB.");
    await requireFeatureAccess();
    const started = Date.now();
    const fd = new FormData();
    fd.append("audio", audio, audioName(audio.type));
    if (audioDatasetEnabled()) fd.append("datasetClipId", voiceClipId(audio));
    if (options?.observe) fd.append("includeRaw", "1");
    if (options?.hint?.trim()) fd.append("prompt", options.hint.trim().slice(0, 600));
    let res: Response;
    const controller = options?.signal ? undefined : new AbortController();
    const timer = controller && setTimeout(() => controller.abort(), 120_000);
    try {
      res = await fetch(`${BASE}/v1/transcribe`, { method: "POST", body: fd, signal: options?.signal ?? controller?.signal });
    } catch (cause) {
      clearTimeout(timer);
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
    const body = await res.json().catch(() => null).finally(() => clearTimeout(timer)) as {
      text?: unknown;
      raw?: string;
      model?: string;
      ignored?: boolean;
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
      const retryAfter = Number(res.headers.get("retry-after") ?? NaN);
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
    if (options?.observe) {
      const text = typeof body?.text === "string" ? body.text : "";
      options.observe({ raw: body?.raw ?? body?.dropped ?? text, text,
        provider: [body?.provider, body?.model].filter(Boolean).join(" · "),
        latencyMs, droppedSegments: body?.droppedSegments, lowConfidence: body?.lowConfidence });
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
      if (body?.ignored === true) return { text: "", ignored: true, language: "id-ID", provider: body.provider };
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
  parseOrder: async (text, context) => {
    await requireFeatureAccess();
    return req("/v1/orders/parse", json({ text, context }));
  },
  summarizeOwnerBatch: async (input) => {
    await requireFeatureAccess();
    return validateOwnerBatchResult(await req("/v1/owner/batches/summarize", json(input)), input.batchId, input.catalog);
  },
  parseReceipt: async (image) => {
    await requireFeatureAccess();
    return req("/v1/receipts/parse", upload("image", image, "struk.jpg"));
  },
  listTransactions: (p = {}) => cachedGet(`/v1/transactions${qs({ storeId: p.storeId && p.storeId !== "default" ? p.storeId : undefined, from: p.from, to: p.to, type: p.type, types: p.types?.join(","), limit: p.limit?.toString() })}`, 10_000),
  saveVoiceBatch: async (input) => {
    await requireFeatureAccess();
    const result = await req<VoiceSaveResult>("/v1/owner/batches", json(input));
    invalidateReads();
    return result;
  },
  createTransaction: async (tx) => {
    await requireFeatureAccess();
    const res = await req<ReturnType<PetungApi["createTransaction"]> extends Promise<infer U> ? U : never>("/v1/transactions", json(tx));
    invalidateReads();
    return res;
  },
  updateTransaction: async (id, patch) => {
    await requireFeatureAccess();
    const res = await req<ReturnType<PetungApi["updateTransaction"]> extends Promise<infer U> ? U : never>(`/v1/transactions/${id}`, json(patch, "PATCH"));
    invalidateReads();
    return res;
  },
  deleteTransaction: async (id) => {
    await requireFeatureAccess();
    await req(`/v1/transactions/${id}`, { method: "DELETE" });
    invalidateReads();
  },
  getSummary: (range) => cachedGet(`/v1/summary${qs({ range })}`, 15_000),
};
