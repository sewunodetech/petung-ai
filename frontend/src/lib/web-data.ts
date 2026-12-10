"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Transaction } from "./api";
import { addDays, demoOptionsFor, demoTransactions, startOfDay } from "./analytics";
import { storeSeed, useActiveStoreId } from "./active-store";

/** Below this many real sales the dashboard shows the labelled demo dataset. */
export const MIN_REAL_SALES = 30;
const HISTORY_DAYS = 120;

const cache = new Map<string, Promise<Transaction[]>>();
const listeners = new Set<() => void>();

function load(storeId: string) {
  let hit = cache.get(storeId);
  if (!hit) {
    hit = api.listTransactions({ storeId, from: addDays(startOfDay(new Date()), -HISTORY_DAYS).toISOString(), limit: 5000 })
      .then((l) => l.filter((t) => !t.isDemo))
      .catch(() => { cache.delete(storeId); return [] as Transaction[]; });
    cache.set(storeId, hit);
  }
  return hit;
}

/** Drop the cached lists (after an edit) and notify every mounted consumer. */
export function invalidateWebData() {
  cache.clear();
  listeners.forEach((l) => l());
}

/** Real transactions shared across dashboard pages, falling back to labelled demo data when thin. */
export function useWebData() {
  const storeId = useActiveStoreId();
  const [real, setReal] = useState<Transaction[] | null>(null);
  const demo = useMemo(() => (storeId ? demoTransactions(new Date(), 120, demoOptionsFor(storeSeed(storeId))) : []), [storeId]);
  const refresh = useCallback(() => {
    if (!storeId) return () => undefined;
    let alive = true;
    setReal(null);
    load(storeId).then((l) => alive && setReal(l));
    return () => { alive = false; };
  }, [storeId]);
  useEffect(() => {
    const stop = refresh();
    const on = () => { refresh(); };
    listeners.add(on);
    return () => { stop(); listeners.delete(on); };
  }, [refresh]);
  const isDemo = real !== null && real.filter((t) => t.type === "sale").length < MIN_REAL_SALES;
  const txs = useMemo(() => (isDemo ? demo : real ?? []), [isDemo, demo, real]);
  return { loading: real === null, isDemo, txs, real: real ?? [], storeId: storeId ?? "default" };
}

export const TYPE_LABEL: Record<Transaction["type"], string> = {
  sale: "Penjualan", staff_meal: "Makan karyawan", belanja_modal: "Belanja modal", operasional: "Operasional",
};
export const SOURCE_LABEL: Record<Transaction["source"], string> = { kasir: "Kasir", voice: "Suara", receipt: "Foto nota", manual: "Manual" };
export const shortId = (id: string) => `#${id.slice(-4).toUpperCase()}`;
