"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import {
  buildClosingWhatsAppRecap,
  businessInterval,
  dismissCloseOverlay,
  ensureCloseDraft,
  isCloseOverlayDismissed,
  subscribeClosing,
  summarizeClosingDay,
  type ClosingDaySummary,
} from "@/lib/closing";
import { rupiah, tanggal } from "@/lib/format";
import { getStoreProfile, subscribeStore } from "@/lib/store";

export function CloseScheduler() {
  const pathname = usePathname();
  const router = useRouter();
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [closingTime, setClosingTime] = useState("");
  const [summary, setSummary] = useState<ClosingDaySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const loadedKeyRef = useRef("");

  const loadSummary = useCallback(async (businessDate: string) => {
    const profile = getStoreProfile();
    const { start, end } = businessInterval(businessDate, profile);
    setLoading(true);
    setError("");
    try {
      const txs = await api.listTransactions({ from: start.toISOString(), to: end.toISOString() });
      setSummary(summarizeClosingDay(txs, businessDate, profile));
    } catch (cause) {
      setError((cause as Error).message || "Gagal memuat ringkasan hari ini");
    } finally {
      setLoading(false);
    }
  }, []);

  const check = useCallback(() => {
    const profile = getStoreProfile();
    const draft = ensureCloseDraft(new Date());
    if (!profile.onboardingComplete || pathname === "/close" || !draft?.ready) {
      setActiveDate(null);
      loadedKeyRef.current = "";
      return;
    }
    if (isCloseOverlayDismissed(draft.businessDate, profile.closingTime)) {
      setActiveDate(null);
      return;
    }
    setActiveDate(draft.businessDate);
    setClosingTime(profile.closingTime);
    const key = `${draft.businessDate}@${profile.closingTime}`;
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key;
      void loadSummary(draft.businessDate);
    }
  }, [loadSummary, pathname]);

  useEffect(() => {
    check();
    const timer = window.setInterval(check, 30_000);
    const visible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", visible);
    const unsubStore = subscribeStore(check);
    const unsubClose = subscribeClosing(check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      unsubStore();
      unsubClose();
    };
  }, [check]);

  const dismiss = useCallback(() => {
    if (!activeDate) return;
    dismissCloseOverlay(activeDate, closingTime);
    setActiveDate(null);
    setCopied(false);
  }, [activeDate, closingTime]);

  useEffect(() => {
    if (!activeDate) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDate, dismiss]);

  if (!activeDate) return null;

  const goClose = () => {
    dismiss();
    router.push("/close");
  };

  const copyRecap = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(buildClosingWhatsAppRecap(summary));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Gagal menyalin ke clipboard");
    }
  };

  const dateLabel = tanggal(`${activeDate}T12:00:00+07:00`);

  return (
    <div
      className="sheet-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-overlay-title"
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div className="edit-sheet close-overlay-sheet">
        <div className="close-overlay-hero">
          <div>
            <span className="eyebrow">Waktunya tutup warung · {closingTime}</span>
            <h2 id="close-overlay-title">Ringkasan {summary?.storeName || getStoreProfile().name || "Hari Ini"}</h2>
            <p>{dateLabel}</p>
          </div>
          <button type="button" className="close-overlay-x" aria-label="Tutup ringkasan" onClick={dismiss}>✕</button>
        </div>

        {loading && !summary ? (
          <div className="skeleton" style={{ minHeight: 160 }} />
        ) : error && !summary ? (
          <div className="error-state">
            <p className="small muted">{error}</p>
            <button type="button" className="btn btn-soft compact-btn" onClick={() => void loadSummary(activeDate)}>Coba muat lagi</button>
          </div>
        ) : summary && (
          <>
            <div className="close-overlay-profit">
              <span className="small muted bold">Laba bersih hari ini</span>
              <strong style={{ color: summary.profit < 0 ? "var(--red)" : "var(--green)" }}>{rupiah(summary.profit)}</strong>
              <span className="small muted">
                Omzet {rupiah(summary.revenue)} ({summary.saleCount} transaksi) · Keluar {rupiah(summary.expenses)}
              </span>
            </div>

            <div className="close-kpis">
              <div>
                <span>Tunai (laci kas)</span>
                <strong>{rupiah(summary.tunai)}</strong>
                <small>Modal {rupiah(summary.belanjaModal)}</small>
              </div>
              <div>
                <span>QRIS (rekening)</span>
                <strong>{rupiah(summary.qris)}</strong>
                <small>Operasional {rupiah(summary.operasional)}</small>
              </div>
            </div>

            {summary.otherPayment > 0 && (
              <p className="small muted">Catatan tanpa metode bayar: {rupiah(summary.otherPayment)}</p>
            )}

            {summary.topItems.length > 0 && (
              <div className="close-overlay-top">
                <span className="small bold">Menu paling laku hari ini</span>
                {summary.topItems.map((item, idx) => (
                  <div className="close-overlay-top-row" key={item.name}>
                    <span>{idx + 1}. {item.name} ×{item.qty}</span>
                    <strong>{rupiah(item.revenue)}</strong>
                  </div>
                ))}
              </div>
            )}

            {summary.pendingReviewCount > 0 && (
              <div className="warning-box">
                Ada {summary.pendingReviewCount} catatan suara belum dicek — rapikan dulu sebelum konfirmasi tutup.
              </div>
            )}
          </>
        )}

        <div className="close-overlay-actions">
          <button type="button" className="btn btn-primary" onClick={goClose}>
            Lanjut Tutup Hari &amp; Cek Stok
          </button>
          <div className="close-overlay-subactions">
            <button type="button" className="btn btn-soft compact-btn" disabled={!summary} onClick={() => void copyRecap()}>
              {copied ? "Rekap tersalin!" : "Salin Rekap WA"}
            </button>
            <button type="button" className="btn btn-ghost compact-btn" onClick={dismiss}>
              Nanti dulu
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
