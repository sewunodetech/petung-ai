"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import {
  buildClosingWhatsAppRecap,
  businessDayWindow,
  dismissCloseOverlay,
  ensureCloseDraft,
  isCloseOverlayDismissed,
  subscribeClosing,
  summarizeClosingDay,
  type ClosingDaySummary,
} from "@/lib/closing";
import { rupiah, tanggal } from "@/lib/format";
import { buildWhatsAppUrl, getStoreProfile, subscribeStore } from "@/lib/store";
import { ensureFeatureAccess } from "@/lib/voucher-gate";

export function CloseScheduler() {
  const pathname = usePathname();
  const router = useRouter();
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [closingTime, setClosingTime] = useState("");
  const [summary, setSummary] = useState<ClosingDaySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const loadedKeyRef = useRef("");

  const loadSummary = useCallback(async (businessDate: string) => {
    const profile = getStoreProfile();
    const { start, end } = businessDayWindow(businessDate, profile);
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

  const sendWhatsApp = async () => {
    if (!summary || !(await ensureFeatureAccess())) return;
    const url = buildWhatsAppUrl(buildClosingWhatsAppRecap(summary), getStoreProfile().whatsappNumber);
    window.open(url, "_blank", "noopener,noreferrer");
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
            Lanjut Tutup Hari
          </button>
          <div className="close-overlay-subactions">
            <button type="button" className="btn report-export-btn is-wa compact-btn" aria-label="Kirim rekap ke WhatsApp" disabled={!summary} onClick={() => void sendWhatsApp()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path fill="#25D366" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.2h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Z" />
                <path fill="#fff" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
              </svg>
              <span>WhatsApp</span>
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
