"use client";

export type TrialVoucherOffer = { code: string; days: number };

export type AccessSnapshot = {
  active: boolean;
  status: "exempt" | "active" | "expired" | "none" | string;
  remainingDays?: number | null;
  endsAt?: string | null;
  paymentsOpen?: boolean;
  trialVoucher?: TrialVoucherOffer | null;
};

export const VOUCHER_REQUIRED_MESSAGE = "Masukkan kode voucher untuk mulai mencatat.";

let snapshot: AccessSnapshot | null = null;
let sheetOpener: (() => Promise<boolean>) | null = null;
let inflight: Promise<boolean> | null = null;
const listeners = new Set<(access: AccessSnapshot | null) => void>();

export function setAccessSnapshot(access: AccessSnapshot | null) {
  snapshot = access;
  for (const listener of listeners) listener(access);
}

export function subscribeAccessSnapshot(listener: (access: AccessSnapshot | null) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getAccessSnapshot(): AccessSnapshot | null {
  return snapshot;
}

export async function refreshAccessSnapshot(): Promise<AccessSnapshot | null> {
  try {
    const res = await fetch("/api/v1/access", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json().catch(() => null) as { access?: AccessSnapshot; paymentsOpen?: boolean; trialVoucher?: TrialVoucherOffer | null } | null;
      if (data?.access) setAccessSnapshot({ ...data.access, paymentsOpen: Boolean(data.paymentsOpen), trialVoucher: data.trialVoucher ?? null });
      return snapshot;
    }
  } catch {}
  return snapshot;
}

export function registerVoucherSheet(opener: (() => Promise<boolean>) | null) {
  sheetOpener = opener;
  return () => { if (sheetOpener === opener) sheetOpener = null; };
}

/** Resolves true when the feature may proceed (or after the sheet redeems a code). */
export async function ensureFeatureAccess(): Promise<boolean> {
  if (!snapshot) await refreshAccessSnapshot();
  if (snapshot?.status !== "none") return true;
  if (!sheetOpener) return false;
  if (!inflight) {
    inflight = sheetOpener().finally(() => { inflight = null; });
  }
  return inflight;
}
