"use client";

import type { LineItem, MenuItem, OwnerBatchResult, TxType } from "./api/types";
import type { TranscriptBatch } from "./transcript-batcher";

const KEY = "petung.voice.batches.v1";

export type VoiceBatchStatus = "queued" | "summarizing" | "ready" | "ignored" | "failed";

export interface VoiceBatchRecord extends TranscriptBatch {
  status: VoiceBatchStatus;
  forcedType?: Extract<TxType, "sale" | "staff_meal">;
  summary?: string;
  items?: LineItem[];
  unmatched?: string[];
  transactionId?: string;
  error?: string;
}

export function loadVoiceBatches(): VoiceBatchRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]") as VoiceBatchRecord[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((batch) => batch.id && batch.transcript && batch.createdAt).slice(0, 100).map((batch) => (
      batch.status === "summarizing"
        ? { ...batch, status: "failed", error: "Proses terputus saat halaman ditutup. Coba lagi." }
        : batch
    ));
  } catch {
    return [];
  }
}

export function saveVoiceBatches(batches: VoiceBatchRecord[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(KEY, JSON.stringify(batches.slice(0, 100)));
  } catch {}
}

export function validateOwnerBatchResult(raw: unknown, batchId: string, catalog: MenuItem[]): OwnerBatchResult {
  if (!raw || typeof raw !== "object") throw new Error("AI mengembalikan hasil yang tidak valid.");
  const value = raw as Partial<OwnerBatchResult>;
  const summary = typeof value.summary === "string" ? value.summary.trim() : "";
  if (value.batchId !== batchId || !summary || summary.length > 1000 || (value.kind !== "sale" && value.kind !== "staff_meal") || !Array.isArray(value.items) || !Array.isArray(value.unmatched)) {
    throw new Error("AI mengembalikan hasil yang tidak valid.");
  }
  const active = new Map(catalog.filter((menu) => menu.active !== false).map((menu) => [menu.id, menu]));
  const items = value.items.map((line) => {
    const menu = line && typeof line === "object" ? active.get(line.menuId || "") : undefined;
    if (!menu || typeof line.qty !== "number" || !Number.isFinite(line.qty) || line.qty <= 0 || line.qty > 1000) {
      throw new Error("Saran AI tidak cocok dengan katalog aktif.");
    }
    return { menuId: menu.id, name: menu.name, price: menu.price, qty: line.qty };
  });
  const unmatched = value.unmatched.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()).slice(0, 100);
  const total = Math.round(items.reduce((sum, line) => sum + line.qty * line.price, 0));
  return { batchId, summary, kind: value.kind, items, total, unmatched };
}
