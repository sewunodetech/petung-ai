"use client";

import type { MenuItem, Transaction } from "./api";
import { getStoreProfile, type StoreProfile } from "./store";
import { businessDateForInstant, businessInterval, latestClosedBusinessDate } from "./business-time";

export { businessDateForInstant, businessInterval, latestClosedBusinessDate, localDateKey } from "./business-time";

const DRAFTS_KEY = "petung.close.drafts.v1";
const SNAPSHOTS_KEY = "petung.close.snapshots.v1";
const CHANGE_EVENT = "petung:close-change";

export interface StockCount {
  opening: number | null;
  restock: number | null;
  physicalClosing: number | null;
}

export interface CloseDraft {
  businessDate: string;
  ready: boolean;
  readyAt: string;
  updatedAt: string;
  stock: Record<string, StockCount>;
}

export interface CloseItemSnapshot {
  menuId: string;
  name: string;
  sold: number;
  otherOut: number;
  opening: number | null;
  restock: number | null;
  estimatedClosing: number | null;
  physicalClosing: number | null;
  discrepancy: number | null;
}

export interface CloseSnapshot {
  id: string;
  businessDate: string;
  openedAt: string;
  closedAt: string;
  confirmedAt: string;
  storeName: string;
  transactionIds: string[];
  revenue: number;
  saleCount: number;
  staffMealValue: number;
  items: CloseItemSnapshot[];
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { return JSON.parse(localStorage.getItem(key) || "") as T; } catch { return fallback; }
}

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function getCloseDrafts(): CloseDraft[] {
  return read<CloseDraft[]>(DRAFTS_KEY, []);
}

export function getCloseSnapshots(): CloseSnapshot[] {
  return read<CloseSnapshot[]>(SNAPSHOTS_KEY, []);
}

export function ensureCloseDraft(now = new Date(), forceEarly = false) {
  const profile = getStoreProfile();
  const completedAt = profile.completedAt ? new Date(profile.completedAt) : undefined;
  const businessDate = forceEarly
    ? businessDateForInstant(now, profile)
    : latestClosedBusinessDate(now, profile, completedAt);
  if (!businessDate) return null;
  if (getCloseSnapshots().some((snapshot) => snapshot.businessDate === businessDate)) return null;
  const { end } = businessInterval(businessDate, profile);
  const ready = now >= end;
  if (!ready && !forceEarly) return null;
  const drafts = getCloseDrafts();
  const index = drafts.findIndex((draft) => draft.businessDate === businessDate);
  const next: CloseDraft = index >= 0
    ? { ...drafts[index], ready: drafts[index].ready || ready, readyAt: end.toISOString() }
    : { businessDate, ready, readyAt: end.toISOString(), updatedAt: now.toISOString(), stock: {} };
  if (index >= 0) drafts[index] = next; else drafts.push(next);
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  emit();
  return next;
}

export function saveCloseDraft(draft: CloseDraft) {
  const drafts = getCloseDrafts();
  const next = { ...draft, updatedAt: new Date().toISOString() };
  const index = drafts.findIndex((item) => item.businessDate === draft.businessDate);
  if (index >= 0) drafts[index] = next; else drafts.push(next);
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  emit();
}

export function needsVoiceReview(tx: Transaction) {
  if (tx.reviewStatus === "discarded") return false;
  if (tx.reviewStatus === "pending") return true;
  return tx.source === "voice" && !tx.paymentMethod && tx.reviewStatus !== "confirmed";
}

export function countsInSummary(tx: Transaction) {
  return tx.reviewStatus !== "pending" && tx.reviewStatus !== "discarded";
}

export function isRealStoreTransaction(tx: Transaction, profile: StoreProfile) {
  return !(profile.onboardingComplete && tx.isDemo === true);
}

export function transactionsForBusinessDate(all: Transaction[], businessDate: string, profile: StoreProfile) {
  const { start, end } = businessInterval(businessDate, profile);
  return all.filter((tx) => {
    const at = new Date(tx.at);
    return at >= start && at < end && isRealStoreTransaction(tx, profile);
  });
}

export function buildCloseSnapshot(
  draft: CloseDraft,
  transactions: Transaction[],
  catalog: MenuItem[],
  profile: StoreProfile,
  now = new Date(),
): CloseSnapshot {
  const included = transactions.filter(countsInSummary);
  const sales = included.filter((tx) => tx.type === "sale");
  const other = included.filter((tx) => tx.type === "staff_meal");
  const quantity = (menuId: string, list: Transaction[]) => list.reduce(
    (total, tx) => total + tx.items.filter((line) => line.menuId === menuId).reduce((sum, line) => sum + line.qty, 0), 0,
  );
  const items = catalog.map((menu): CloseItemSnapshot => {
    const stock = draft.stock[menu.id] ?? { opening: null, restock: null, physicalClosing: null };
    const sold = quantity(menu.id, sales);
    const otherOut = quantity(menu.id, other);
    const estimatedClosing = stock.opening === null ? null : stock.opening + (stock.restock ?? 0) - sold - otherOut;
    return {
      menuId: menu.id, name: menu.name, sold, otherOut,
      opening: stock.opening, restock: stock.restock, estimatedClosing,
      physicalClosing: stock.physicalClosing,
      discrepancy: estimatedClosing === null || stock.physicalClosing === null ? null : stock.physicalClosing - estimatedClosing,
    };
  });
  const { start, end } = businessInterval(draft.businessDate, profile);
  return {
    id: `close-${draft.businessDate}`,
    businessDate: draft.businessDate,
    openedAt: start.toISOString(),
    closedAt: end.toISOString(),
    confirmedAt: now.toISOString(),
    storeName: profile.name || "Warung",
    transactionIds: included.map((tx) => tx.id),
    revenue: sales.reduce((sum, tx) => sum + tx.total, 0),
    saleCount: sales.length,
    staffMealValue: other.reduce((sum, tx) => sum + tx.total, 0),
    items,
  };
}

export function confirmClose(snapshot: CloseSnapshot, { overwrite = false } = {}) {
  const snapshots = getCloseSnapshots();
  const existingIndex = snapshots.findIndex((item) => item.businessDate === snapshot.businessDate);
  if (existingIndex >= 0) {
    if (!overwrite) throw new Error("Hari usaha ini sudah ditutup. Snapshot lama tetap dipertahankan.");
    snapshots[existingIndex] = snapshot;
  } else {
    snapshots.push(snapshot);
  }
  localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots));
  emit();
}

export function subscribeClosing(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
