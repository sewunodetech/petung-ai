"use client";
import { useEffect, useState } from "react";
import { DEFAULT_STORE_ID } from "./api/types";

/* Active warung for the web dashboard. The PWA never sets it, so it keeps reading the default store. */
const KEY = "petung.web.activeStore.v1";
const EVENT = "petung:active-store";

export function getActiveStoreId(): string {
  if (typeof window === "undefined") return DEFAULT_STORE_ID;
  try { return localStorage.getItem(KEY) || DEFAULT_STORE_ID; } catch { return DEFAULT_STORE_ID; }
}

export function setActiveStoreId(id: string) {
  try { localStorage.setItem(KEY, id); } catch {}
  window.dispatchEvent(new Event(EVENT));
}

export function useActiveStoreId() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setId(getActiveStoreId());
    on();
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener("storage", on); };
  }, []);
  return id;
}

/** Stable small hash so each warung gets its own deterministic demo dataset. */
export function storeSeed(id: string) {
  if (id === DEFAULT_STORE_ID) return 20251206;
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
