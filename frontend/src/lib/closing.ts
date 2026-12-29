"use client";

import type { MenuItem, Transaction } from "./api";
import { getStoreProfile, type StoreProfile } from "./store";
import { rupiah } from "./format";
import { businessDateForInstant, businessDayWindow, businessInterval, latestClosedBusinessDate } from "./business-time";

export { businessDateForInstant, businessDayWindow, businessInterval, latestClosedBusinessDate, localDateKey } from "./business-time";

const DRAFTS_KEY = "petung.close.drafts.v1";
const SNAPSHOTS_KEY = "petung.close.snapshots.v1";
const OVERLAY_DISMISSED_KEY = "petung.close.overlay.dismissed.v1";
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
  // only write + notify on a real change: listeners (CloseScheduler) call this again on every emit
  if (index >= 0 && drafts[index].ready === next.ready && drafts[index].readyAt === next.readyAt) return drafts[index];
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
  const { start, end } = businessDayWindow(businessDate, profile);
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

export interface ClosingTopItem {
  name: string;
  qty: number;
  revenue: number;
}

export interface ClosingDaySummary {
  businessDate: string;
  storeName: string;
  openingTime: string;
  closingTime: string;
  revenue: number;
  saleCount: number;
  belanjaModal: number;
  operasional: number;
  expenses: number;
  profit: number;
  tunai: number;
  qris: number;
  otherPayment: number;
  pendingReviewCount: number;
  topItems: ClosingTopItem[];
}

export function summarizeClosingDay(
  all: Transaction[],
  businessDate: string,
  profile: StoreProfile,
): ClosingDaySummary {
  const dayTxs = transactionsForBusinessDate(all, businessDate, profile);
  const included = dayTxs.filter(countsInSummary);
  const sales = included.filter((tx) => tx.type === "sale");
  const belanjaModal = included.filter((tx) => tx.type === "belanja_modal").reduce((sum, tx) => sum + tx.total, 0);
  const operasional = included
    .filter((tx) => tx.type === "operasional" || tx.type === "staff_meal")
    .reduce((sum, tx) => sum + tx.total, 0);
  const revenue = sales.reduce((sum, tx) => sum + tx.total, 0);
  const expenses = belanjaModal + operasional;
  const tunai = sales.filter((tx) => tx.paymentMethod === "tunai").reduce((sum, tx) => sum + tx.total, 0);
  const qris = sales.filter((tx) => tx.paymentMethod === "qris").reduce((sum, tx) => sum + tx.total, 0);
  const otherPayment = Math.max(0, revenue - tunai - qris);
  const pendingReviewCount = dayTxs.filter(needsVoiceReview).length;

  const byItem = new Map<string, ClosingTopItem>();
  for (const tx of sales) {
    for (const line of tx.items) {
      const key = line.menuId || line.name.toLowerCase();
      const prev = byItem.get(key) ?? { name: line.name, qty: 0, revenue: 0 };
      prev.qty = Math.round((prev.qty + line.qty) * 100) / 100;
      prev.revenue += Math.round(line.qty * line.price);
      byItem.set(key, prev);
    }
  }
  const topItems = [...byItem.values()]
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name))
    .slice(0, 3);

  return {
    businessDate,
    storeName: profile.name || "Warung",
    openingTime: profile.openingTime,
    closingTime: profile.closingTime,
    revenue,
    saleCount: sales.length,
    belanjaModal,
    operasional,
    expenses,
    profit: revenue - expenses,
    tunai,
    qris,
    otherPayment,
    pendingReviewCount,
    topItems,
  };
}

export function buildClosingWhatsAppRecap(summary: ClosingDaySummary): string {
  const lines = [
    `*Rekap Tutup Hari · ${summary.storeName}*`,
    `Tanggal usaha: ${summary.businessDate} (${summary.openingTime} sampai ${summary.closingTime})`,
    "",
    `Omzet: ${rupiah(summary.revenue)} (${summary.saleCount} penjualan)`,
    `Belanja modal: ${rupiah(summary.belanjaModal)}`,
    `Operasional: ${rupiah(summary.operasional)}`,
    `*Laba bersih: ${rupiah(summary.profit)}*`,
  ];
  if (summary.tunai > 0 || summary.qris > 0 || summary.otherPayment > 0) {
    const parts = [
      `Tunai: ${rupiah(summary.tunai)}`,
      `QRIS: ${rupiah(summary.qris)}`,
      ...(summary.otherPayment > 0 ? [`Belum disebut: ${rupiah(summary.otherPayment)}`] : []),
    ];
    lines.push("", parts.join(" · "));
  }
  if (summary.topItems.length > 0) {
    lines.push("", "Menu terlaris:");
    summary.topItems.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.name} ×${item.qty} (${rupiah(item.revenue)})`);
    });
  }
  return lines.join("\n");
}

export function isCloseOverlayDismissed(businessDate: string, closingTime: string): boolean {
  const map = read<Record<string, string>>(OVERLAY_DISMISSED_KEY, {});
  return map[businessDate] === closingTime;
}

export function dismissCloseOverlay(businessDate: string, closingTime: string) {
  if (typeof window === "undefined") return;
  const map = read<Record<string, string>>(OVERLAY_DISMISSED_KEY, {});
  // Keep only the latest 14 dismissed entries to avoid unbounded localStorage growth.
  const entries = Object.entries({ ...map, [businessDate]: closingTime }).slice(-14);
  localStorage.setItem(OVERLAY_DISMISSED_KEY, JSON.stringify(Object.fromEntries(entries)));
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
