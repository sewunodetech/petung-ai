"use client";

import type { MenuItem, Transaction } from "./api";
import { getStoreProfile, type StoreProfile } from "./store";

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

const pad = (n: number) => String(n).padStart(2, "0");

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDate(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

function minutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function businessInterval(businessDate: string, profile: Pick<StoreProfile, "openingTime" | "closingTime">) {
  const start = localDate(businessDate);
  start.setMinutes(minutes(profile.openingTime));
  const end = localDate(businessDate);
  end.setMinutes(minutes(profile.closingTime));
  if (minutes(profile.closingTime) <= minutes(profile.openingTime)) end.setDate(end.getDate() + 1);
  return { start, end };
}

/** Business date is the local date of the most recent configured opening. */
export function businessDateForInstant(now: Date, profile: Pick<StoreProfile, "openingTime" | "closingTime">) {
  const today = localDateKey(now);
  const opening = businessInterval(today, profile).start;
  if (now >= opening) return today;
  const previous = localDate(today);
  previous.setDate(previous.getDate() - 1);
  return localDateKey(previous);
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
  const businessDate = businessDateForInstant(now, profile);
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

export function confirmClose(snapshot: CloseSnapshot) {
  const snapshots = getCloseSnapshots();
  if (snapshots.some((item) => item.businessDate === snapshot.businessDate)) {
    throw new Error("Hari usaha ini sudah ditutup. Snapshot lama tetap dipertahankan.");
  }
  snapshots.push(snapshot);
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
