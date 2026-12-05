import { validateOwnerBatchResult } from "../voice-batches";
import type { PetungApi } from "./types";

const BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
  return res.status === 204 ? (undefined as T) : res.json();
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

export const liveApi: PetungApi = {
  getMenu: () => req("/v1/menu"),
  transcribe: (audio) => req("/v1/transcribe", upload("audio", audio, "audio.webm")),
  parseOrder: (text, context) => req("/v1/orders/parse", json({ text, context })),
  summarizeOwnerBatch: async (input) => validateOwnerBatchResult(
    await req("/v1/owner/batches/summarize", json(input)), input.batchId, input.catalog,
  ),
  parseReceipt: (image) => req("/v1/receipts/parse", upload("image", image, "struk.jpg")),
  listTransactions: (p = {}) => req(`/v1/transactions${qs(p)}`),
  createTransaction: (tx) => req("/v1/transactions", json(tx)),
  updateTransaction: (id, patch) => req(`/v1/transactions/${id}`, json(patch, "PATCH")),
  deleteTransaction: (id) => req(`/v1/transactions/${id}`, { method: "DELETE" }),
  getSummary: (range) => req(`/v1/summary${qs({ range })}`),
};
