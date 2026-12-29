"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ensureFeatureAccess,
  refreshAccessSnapshot,
  registerVoucherSheet,
  subscribeAccessSnapshot,
  type AccessSnapshot,
} from "@/lib/voucher-gate";

type AccessGateContextValue = {
  access: AccessSnapshot | null;
  loaded: boolean;
  openSheet: () => Promise<boolean>;
  requireAccess: () => Promise<boolean>;
};

const AccessGateContext = createContext<AccessGateContextValue>({
  access: null,
  loaded: false,
  openSheet: async () => false,
  requireAccess: ensureFeatureAccess,
});

export function useVoucherGate() {
  return useContext(AccessGateContext);
}

export function AccessGate({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<AccessSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resolverRef = useRef<((ok: boolean) => void) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubscribe = subscribeAccessSnapshot((next) => setAccess(next));
    let cancelled = false;
    refreshAccessSnapshot().finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; unsubscribe(); };
  }, []);

  const close = useCallback((ok: boolean) => {
    setSheetOpen(false);
    setBusy(false);
    setError("");
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(ok);
  }, []);

  const openSheet = useCallback(() => new Promise<boolean>((resolve) => {
    resolverRef.current = resolve;
    setError("");
    setCode("");
    setBusy(false);
    setSheetOpen(true);
  }), []);

  useEffect(() => registerVoucherSheet(openSheet), [openSheet]);

  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(false); };
    window.addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => { window.removeEventListener("keydown", onKey); window.clearTimeout(timer); };
  }, [sheetOpen, close]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) { setError("Masukkan kode voucher terlebih dahulu."); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/v1/vouchers/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Kode voucher gagal dipakai.");
      await refreshAccessSnapshot();
      close(true);
    } catch (err) {
      setError((err as Error).message || "Kode voucher gagal dipakai.");
      setBusy(false);
    }
  };

  const requireAccess = useCallback(() => ensureFeatureAccess(), []);

  return (
    <AccessGateContext.Provider value={{ access, loaded, openSheet, requireAccess }}>
      {children}
      {sheetOpen && (
        <div className="voucher-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(false); }}>
          <section className="voucher-sheet" role="dialog" aria-modal="true" aria-labelledby="voucher-sheet-title">
            <div className="voucher-sheet-handle" aria-hidden="true" />
            <h2 id="voucher-sheet-title">Masukkan kode voucher untuk mulai mencatat</h2>
            <p className="small muted voucher-sheet-note">Pakai kode voucher untuk membuka fitur Sebut AI. Satu akun cukup memakai satu kode.</p>
            {access?.status === "none" && access.trialVoucher && (
              <button
                type="button"
                className="voucher-trial-offer"
                onClick={() => {
                  setCode(access.trialVoucher!.code);
                  setError("");
                  inputRef.current?.focus();
                }}
              >
                <strong>Coba gratis {access.trialVoucher.days} hari dengan kode {access.trialVoucher.code}</strong>
                <span>Ketuk untuk mengisi kode, lalu tekan Pakai kode.</span>
              </button>
            )}
            {error && <p className="access-msg err" role="alert">{error}</p>}
            <form className="stack voucher-sheet-form" onSubmit={submit} noValidate>
              <label className="field-label" htmlFor="voucher-sheet-code">Kode voucher</label>
              <input
                ref={inputRef}
                id="voucher-sheet-code"
                className="field voucher-input"
                placeholder="Tulis kode di sini"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={64}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
              />
              <button className="btn btn-primary btn-block" type="submit" disabled={busy}>{busy ? "Memeriksa…" : "Pakai kode"}</button>
            </form>
            {access?.paymentsOpen ? (
              <Link className="btn btn-soft btn-block voucher-sheet-buy" href="/bayar" onClick={() => close(false)}>Beli paket</Link>
            ) : (
              <div className="pay-soon-box voucher-sheet-soon" role="note">Paket berbayar segera dibuka</div>
            )}
            <div className="voucher-sheet-links">
              <Link href="/settings#bantuan" onClick={() => close(false)}>Bantuan</Link>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => close(false)}>Nanti saja</button>
            </div>
          </section>
        </div>
      )}
    </AccessGateContext.Provider>
  );
}

export function AccessNotice() {
  const { access, loaded, openSheet } = useVoucherGate();
  if (!loaded || access?.status !== "none") return null;
  return (
    <div className="access-inactive-row">
      <button type="button" className="access-inactive-chip" onClick={() => void openSheet()}>Belum aktif, masukkan kode</button>
    </div>
  );
}
