"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Transaction } from "./api";
import { addDays, demoTransactions, startOfDay } from "./analytics";

/** Below this many real sales the dashboard shows the labelled demo dataset. */
export const MIN_REAL_SALES = 30;
const HISTORY_DAYS = 120;

let cache: Promise<Transaction[]> | null = null;
const listeners = new Set<() => void>();

function load() {
  cache ??= api.listTransactions({ from: addDays(startOfDay(new Date()), -HISTORY_DAYS).toISOString(), limit: 5000 })
    .then((l) => l.filter((t) => !t.isDemo))
    .catch(() => { cache = null; return [] as Transaction[]; });
  return cache;
}

/** Drop the cached list (after an edit) and notify every mounted consumer. */
export function invalidateWebData() {
  cache = null;
  listeners.forEach((l) => l());
}

/** Real transactions shared across dashboard pages, falling back to labelled demo data when thin. */
export function useWebData() {
  const [real, setReal] = useState<Transaction[] | null>(null);
  const demo = useMemo(() => demoTransactions(), []);
  const refresh = useCallback(() => { let alive = true; load().then((l) => alive && setReal(l)); return () => { alive = false; }; }, []);
  useEffect(() => {
    const stop = refresh();
    const on = () => { refresh(); };
    listeners.add(on);
    return () => { stop(); listeners.delete(on); };
  }, [refresh]);
  const isDemo = real !== null && real.filter((t) => t.type === "sale").length < MIN_REAL_SALES;
  const txs = useMemo(() => (isDemo ? demo : real ?? []), [isDemo, demo, real]);
  return { loading: real === null, isDemo, txs, real: real ?? [] };
}

export const TYPE_LABEL: Record<Transaction["type"], string> = {
  sale: "Penjualan", staff_meal: "Makan karyawan", belanja_modal: "Belanja modal", operasional: "Operasional",
};
export const SOURCE_LABEL: Record<Transaction["source"], string> = { kasir: "Kasir", voice: "Suara", receipt: "Foto nota", manual: "Manual" };
export const shortId = (id: string) => `#${id.slice(-4).toUpperCase()}`;
