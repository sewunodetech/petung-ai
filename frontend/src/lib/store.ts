"use client";

import { SEED_MENU } from "./menu";
import type { MenuItem, StoreProfileDTO } from "./api/types";

const PROFILE_KEY = "petung.store.profile.v1";
const CATALOG_KEY = "petung.store.catalog.v1";
const CHANGE_EVENT = "petung:store-change";

export interface StoreProfile {
  name: string;
  openingTime: string;
  closingTime: string;
  whatsappNumber?: string;
  onboardingComplete: boolean;
  completedAt?: string;
}

export const DEFAULT_PROFILE: StoreProfile = {
  name: "",
  openingTime: "07:00",
  closingTime: "21:00",
  whatsappNumber: "",
  onboardingComplete: false,
};

/** Normalizes Indonesian phone numbers ("0812-3456-7890", "+62 812...") into wa.me format ("6281234567890"). */
export function formatWhatsAppPhone(raw?: string): string {
  const digits = (raw ?? "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

export function buildWhatsAppUrl(text: string, phone?: string): string {
  const normalized = formatWhatsAppPhone(phone);
  const encoded = encodeURIComponent(text);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const value = localStorage.getItem(key);
    return value ? { ...fallback, ...JSON.parse(value) } : fallback;
  } catch {
    return fallback;
  }
}

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function getStoreProfile(): StoreProfile {
  return read(PROFILE_KEY, DEFAULT_PROFILE);
}

export function saveStoreProfile(profile: StoreProfile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  emit();
}

export function getCatalog(): MenuItem[] {
  if (typeof window === "undefined") return SEED_MENU.map((item) => ({ ...item, aliases: [...item.aliases], active: true }));
  try {
    const value = localStorage.getItem(CATALOG_KEY);
    if (!value) return SEED_MENU.map((item) => ({ ...item, aliases: [...item.aliases], active: true }));
    const parsed = JSON.parse(value) as MenuItem[];
    return parsed.map((item) => ({ ...item, aliases: item.aliases ?? [], active: item.active !== false }));
  } catch {
    return SEED_MENU.map((item) => ({ ...item, aliases: [...item.aliases], active: true }));
  }
}

export function getActiveCatalog() {
  return getCatalog().filter((item) => item.active !== false);
}

export function saveCatalog(catalog: MenuItem[]) {
  localStorage.setItem(CATALOG_KEY, JSON.stringify(catalog));
  emit();
}

let profileHydrated = false;
let profileLoading: Promise<void> | null = null;

/**
 * Pulls the server profile once per session (the PWA and dashboard hosts have
 * separate localStorage). If the server has none yet, pushes the local one up.
 * Concurrent callers (Header, Settings, Onboarding) share one in-flight request.
 */
export function hydrateProfileFromServer(
  fetchProfile: () => Promise<StoreProfileDTO | null>,
  pushProfile: (p: Omit<StoreProfileDTO, "updatedAt">) => Promise<unknown>,
): Promise<void> {
  if (typeof window === "undefined" || profileHydrated) return Promise.resolve();
  if (profileLoading) return profileLoading;
  profileLoading = (async () => {
    profileHydrated = true;
    try {
      const remote = await fetchProfile();
      const local = getStoreProfile();
      if (remote?.name) {
        const { updatedAt, ...rest } = remote;
        saveStoreProfile({ ...local, ...rest, completedAt: local.completedAt ?? updatedAt });
      } else if (local.onboardingComplete && local.name) {
        await pushProfile(profilePayload(local));
      }
    } catch {
      profileHydrated = false;
    }
  })().finally(() => { profileLoading = null; });
  return profileLoading;
}

export function profilePayload(p: StoreProfile): Omit<StoreProfileDTO, "updatedAt"> {
  return { name: p.name, openingTime: p.openingTime, closingTime: p.closingTime, whatsappNumber: p.whatsappNumber ?? "", onboardingComplete: p.onboardingComplete };
}

let hydratedFromServer = false;

/**
 * Loads the persisted database menu once per session so multiple devices or
 * fresh browsers share the owner's real catalog. Never throws if offline.
 */
export async function hydrateCatalogFromServer(fetchMenu: () => Promise<MenuItem[]>) {
  if (typeof window === "undefined" || hydratedFromServer) return;
  hydratedFromServer = true;
  try {
    const remote = await fetchMenu();
    if (!Array.isArray(remote) || !remote.length) return;
    const normalized = remote.map((item) => ({ ...item, aliases: item.aliases ?? [], active: item.active !== false }));
    localStorage.setItem(CATALOG_KEY, JSON.stringify(normalized));
    emit();
  } catch {
    hydratedFromServer = false;
  }
}

export function newCatalogId(name: string) {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "menu";
  const existing = new Set(getCatalog().map((item) => item.id));
  let id = base;
  let suffix = 2;
  while (existing.has(id)) id = `${base}-${suffix++}`;
  return id;
}

export function subscribeStore(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
