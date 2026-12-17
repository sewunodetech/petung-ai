"use client";

import type { LineItem, MenuItem, OwnerBatchResult, OwnerBatchTransaction, TxType } from "./api/types";
import type { TranscriptBatch } from "./transcript-batcher";

const KEY = "petung.voice.batches.v1";

export const INCOMPLETE_SPEECH = "Sebagian ucapan tidak terbaca. Cek menu, jumlah, dan pembayaran.";
export const HISTORY_REVIEW = "Koreksi riwayat suara";

export function voiceReview(batch: TranscriptBatch, unmatched: string[]) {
  const warning = batch.fromHistory ? HISTORY_REVIEW : batch.incomplete ? INCOMPLETE_SPEECH
    : batch.lowConfidence && !unmatched.length ? "Suara berisik / cek ulang jumlah" : undefined;
  const reasons = warning ? [warning, ...unmatched].slice(0, 100) : unmatched;
  return reasons.length
    ? { reviewStatus: "pending" as const, unmatched: reasons }
    : { reviewStatus: "confirmed" as const, unmatched: undefined };
}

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

function validateLines(rawItems: unknown, active: Map<string, MenuItem>): LineItem[] {
  if (!Array.isArray(rawItems)) throw new Error("AI mengembalikan hasil yang tidak valid.");
  return rawItems.map((line) => {
    const row = line && typeof line === "object" ? line as Partial<LineItem> : undefined;
    const menu = row ? active.get(row.menuId || "") : undefined;
    if (!menu || typeof row?.qty !== "number" || !Number.isFinite(row.qty) || row.qty <= 0 || row.qty > 1000) {
      throw new Error("Saran AI tidak cocok dengan katalog aktif.");
    }
    return { menuId: menu.id, name: menu.name, price: menu.price, qty: row.qty };
  });
}

export function validateOwnerBatchResult(raw: unknown, batchId: string, catalog: MenuItem[]): OwnerBatchResult {
  if (!raw || typeof raw !== "object") throw new Error("AI mengembalikan hasil yang tidak valid.");
  const value = raw as Partial<OwnerBatchResult>;
  const summary = typeof value.summary === "string" ? value.summary.trim() : "";
  if (value.batchId !== batchId || !summary || summary.length > 1000 || (value.kind !== "sale" && value.kind !== "staff_meal") || !Array.isArray(value.items) || !Array.isArray(value.unmatched)) {
    throw new Error("AI mengembalikan hasil yang tidak valid.");
  }
  const active = new Map(catalog.filter((menu) => menu.active !== false).map((menu) => [menu.id, menu]));
  const items = validateLines(value.items, active);
  const unmatched = value.unmatched.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()).slice(0, 100);
  const total = Math.round(items.reduce((sum, line) => sum + line.qty * line.price, 0));
  const paymentMethod = value.paymentMethod === "tunai" || value.paymentMethod === "qris" ? value.paymentMethod : undefined;
  const duplicateOfId = typeof value.duplicateOfId === "string" && value.duplicateOfId.trim() ? value.duplicateOfId.trim() : undefined;
  let transactions: OwnerBatchTransaction[] | undefined;
  if (Array.isArray(value.transactions) && value.transactions.length > 0) {
    transactions = value.transactions.slice(0, 10).map((tx) => {
      const txItems = validateLines(tx.items, active);
      const txUnmatched = Array.isArray(tx.unmatched)
        ? tx.unmatched.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()).slice(0, 100)
        : [];
      const txPay = tx.paymentMethod === "tunai" || tx.paymentMethod === "qris" ? tx.paymentMethod : undefined;
      return {
        summary: typeof tx.summary === "string" && tx.summary.trim() ? tx.summary.trim().slice(0, 1000) : summary,
        kind: tx.kind === "staff_meal" ? "staff_meal" : "sale",
        ...(txPay ? { paymentMethod: txPay } : {}),
        items: txItems,
        total: Math.round(txItems.reduce((sum, line) => sum + line.qty * line.price, 0)),
        unmatched: txUnmatched,
      };
    });
  }
  return {
    batchId, summary, kind: value.kind, items, total, unmatched,
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(duplicateOfId ? { duplicateOfId } : {}),
    ...(transactions ? { transactions } : {}),
  };
}
