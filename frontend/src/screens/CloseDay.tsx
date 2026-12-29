"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { VoiceReviewCard } from "@/components/VoiceReviewCard";
import { HISTORY_REVIEW } from "@/lib/voice-batches";
import { useToast } from "@/components/Toast";
import { api, type MenuItem, type Transaction } from "@/lib/api";
import {
  buildCloseSnapshot, businessDateForInstant, businessDayWindow, businessInterval, confirmClose, countsInSummary, ensureCloseDraft, getCloseDrafts, getCloseSnapshots,
  needsVoiceReview, type CloseDraft, type CloseSnapshot,
} from "@/lib/closing";
import { rupiah, tanggal } from "@/lib/format";
import { buildWhatsAppUrl, getCatalog, getStoreProfile, hydrateCatalogFromServer, type StoreProfile } from "@/lib/store";
import { ensureFeatureAccess } from "@/lib/voucher-gate";

export default function CloseDay() {
  const [profile, setProfile] = useState<StoreProfile | null>(null);
  const [draft, setDraft] = useState<CloseDraft | null>(null);
  const [catalog, setCatalog] = useState<MenuItem[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [snapshot, setSnapshot] = useState<CloseSnapshot | null>(null);
  const [reopening, setReopening] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await hydrateCatalogFromServer(() => api.getMenu({ includeArchived: true }));
      const nextProfile = getStoreProfile();
      const todayDate = businessDateForInstant(new Date(), nextProfile);
      const existingSnap = getCloseSnapshots().find((item) => item.businessDate === todayDate) ?? null;
      const nextDraft = ensureCloseDraft(new Date(), true) ?? getCloseDrafts().find((item) => item.businessDate === todayDate) ?? {
        businessDate: todayDate,
        ready: false,
        readyAt: businessInterval(todayDate, nextProfile).end.toISOString(),
        updatedAt: new Date().toISOString(),
        stock: {},
      };
      setProfile(nextProfile);
      setCatalog(getCatalog());
      setDraft(nextDraft);
      const interval = businessDayWindow(nextDraft.businessDate, nextProfile);
      const all = await api.listTransactions({ from: interval.start.toISOString(), to: interval.end.toISOString() });
      setTransactions(all.filter((tx) => !(nextProfile.onboardingComplete && tx.isDemo)));
      setSnapshot(existingSnap);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!confirming) return;
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setConfirming(false);
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [confirming]);

  const pending = transactions.filter(needsVoiceReview);
  const included = transactions.filter(countsInSummary);
  const sales = included.filter((tx) => tx.type === "sale");
  const staff = included.filter((tx) => tx.type === "staff_meal");
  const tunaiTotal = sales.filter((tx) => tx.paymentMethod === "tunai").reduce((sum, tx) => sum + tx.total, 0);
  const qrisTotal = sales.filter((tx) => tx.paymentMethod === "qris").reduce((sum, tx) => sum + tx.total, 0);

  const confirmAllPending = async () => {
    if (!pending.length || confirmingAll) return;
    setConfirmingAll(true);
    try {
      const updated = new Map<string, Transaction>();
      for (const tx of pending) {
        if (!tx.items.length || tx.unmatched?.includes(HISTORY_REVIEW)) continue;
        const next = await api.updateTransaction(tx.id, { reviewStatus: "confirmed", unmatched: [] });
        updated.set(next.id, next);
      }
      setTransactions((current) => current.map((item) => updated.get(item.id) ?? item));
      toast.show(`${updated.size} catatan suara dikonfirmasi`);
    } catch (cause) {
      setError((cause as Error).message || "Sebagian gagal dikonfirmasi");
    } finally {
      setConfirmingAll(false);
    }
  };

  const doConfirm = async () => {
    if (!draft || !profile) return;
    if (!(await ensureFeatureAccess())) { setConfirming(false); return; }
    if (pending.some(tx => tx.unmatched?.includes(HISTORY_REVIEW))) {
      setConfirming(false);
      setError("Periksa koreksi riwayat suara satu per satu sebelum menutup hari.");
      return;
    }
    try {
      let currentTxs = transactions;
      if (pending.length) {
        const updated = new Map<string, Transaction>();
        for (const tx of pending) {
          if (!tx.items.length) continue;
          const next = await api.updateTransaction(tx.id, { reviewStatus: "confirmed", unmatched: [] });
          updated.set(next.id, next);
        }
        currentTxs = transactions.map((item) => updated.get(item.id) ?? item);
        setTransactions(currentTxs);
      }
      const next = buildCloseSnapshot(draft, currentTxs, catalog, profile);
      confirmClose(next, { overwrite: true });
      setSnapshot(next);
      setReopening(false);
      setConfirming(false);
      setError("");
      toast.show("Rekap Tutup Hari tersimpan!");
    } catch (cause) {
      setError((cause as Error).message);
      setConfirming(false);
    }
  };

  const sendSnapshotWhatsApp = async (snap: CloseSnapshot) => {
    if (!(await ensureFeatureAccess())) return;
    const lines = [
      `*Tutup Hari ${snap.storeName} · ${tanggal(snap.openedAt)}*`,
      `Penjualan: ${rupiah(snap.revenue)} (${snap.saleCount} transaksi)`,
      ...(snap.staffMealValue > 0 ? [`Konsumsi karyawan: ${rupiah(snap.staffMealValue)}`] : []),
      ...(tunaiTotal > 0 || qrisTotal > 0 ? [`Tunai: ${rupiah(tunaiTotal)} · QRIS: ${rupiah(qrisTotal)}`] : []),
    ];
    const url = buildWhatsAppUrl(lines.join("\n"), getStoreProfile().whatsappNumber);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  if (loading) return <div className="stack" aria-label="Memuat tutup hari"><div className="skeleton" /><div className="skeleton skel-row" /></div>;
  if (error && !draft && !snapshot) return <section className="card error-state"><strong>Tutup Hari belum bisa dimuat</strong><p>{error}</p><button className="btn btn-primary" type="button" onClick={load}>Coba lagi</button></section>;

  if (snapshot && !reopening) {
    return (
      <div className="stack">
        <section className="close-success card stack">
          <span className="success-mark" aria-hidden>✓</span>
          <div><span className="eyebrow">Rekap tersimpan</span><h2>{tanggal(snapshot.openedAt)}</h2></div>
          <div className="close-kpis"><div><span>Penjualan</span><strong>{rupiah(snapshot.revenue)}</strong></div><div><span>Transaksi</span><strong>{snapshot.saleCount}</strong></div></div>
          <p className="small muted">Dikonfirmasi {new Date(snapshot.confirmedAt).toLocaleString("id-ID")}. Jika ada transaksi tambahan, Anda tetap bisa memperbarui rekap.</p>
          <div className="report-export-row">
            <button type="button" className="btn report-export-btn is-wa" aria-label="Kirim rekap ke WhatsApp" onClick={() => void sendSnapshotWhatsApp(snapshot)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path fill="#25D366" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.2h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Z" />
                <path fill="#fff" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
              </svg>
              <span>WhatsApp</span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setReopening(true)}>Perbarui rekap</button>
          </div>
        </section>
        <section className="card stack">
          <div className="section-title">Menu terjual hari ini</div>
          {snapshot.items.filter((item) => item.sold > 0 || item.otherOut > 0).length === 0 ? (
            <p className="small muted">Belum ada item terjual pada rekap ini.</p>
          ) : (
            snapshot.items.filter((item) => item.sold > 0 || item.otherOut > 0).map((item) => (
              <div className="snapshot-row" key={item.menuId}>
                <strong>{item.name}</strong>
                <span className="small muted">
                  Terjual {item.sold}{item.otherOut > 0 ? ` · Karyawan ${item.otherOut}` : ""}
                </span>
              </div>
            ))
          )}
          <Link className="btn btn-ghost btn-block" href="/dashboard">Kembali ke Laporan</Link>
        </section>
        {toast.node}
      </div>
    );
  }

  if (!draft || !profile) return null;
  const interval = businessInterval(draft.businessDate, profile);

  return (
    <div className="stack close-page">
      <section className={`close-status ${draft.ready ? "is-ready" : "is-early"}`}>
        <div>
          <span className="eyebrow">{draft.ready ? "Draf siap" : "Review lebih awal"}</span>
          <h2>{tanggal(interval.start.toISOString())}</h2>
          <p>{profile.openingTime} sampai {profile.closingTime}{!draft.ready ? " · Hari usaha masih berjalan" : " · Siap diperiksa"}</p>
        </div>
        <span className="status-dot" aria-hidden />
      </section>

      {!profile.onboardingComplete && <div className="demo-note">Data contoh ditampilkan sebagai demo. Selesaikan pengaturan toko agar tidak tercampur dengan penutupan asli.</div>}

      <section className="card stack">
        <div className="row between">
          <div><div className="section-title" style={{ margin: 0 }}>Ringkasan hari ini</div><p className="small muted">Dihitung otomatis dari catatan yang sudah masuk.</p></div>
          <span className="tag tag-modal">Lokal</span>
        </div>
        <div className="close-kpis">
          <div><span>Penjualan</span><strong>{rupiah(sales.reduce((sum, tx) => sum + tx.total, 0))}</strong><small>{sales.length} transaksi</small></div>
          <div><span>Konsumsi karyawan</span><strong>{rupiah(staff.reduce((sum, tx) => sum + tx.total, 0))}</strong><small>{staff.length} catatan</small></div>
          {(tunaiTotal > 0 || qrisTotal > 0) && (
            <>
              <div><span>Tunai (laci kas)</span><strong>{rupiah(tunaiTotal)}</strong></div>
              <div><span>QRIS</span><strong>{rupiah(qrisTotal)}</strong></div>
            </>
          )}
        </div>
      </section>

      <section className="card stack">
        <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div>
            <div className="section-title" style={{ margin: 0 }}>1. Catatan suara perlu dicek</div>
            <p className="small muted">Hanya ucapan yang belum pasti. Bisa konfirmasi sekaligus.</p>
          </div>
          {pending.length > 0 && (
            <button type="button" className="btn btn-soft compact-btn" disabled={confirmingAll} onClick={confirmAllPending}>
              {confirmingAll ? "Menyimpan…" : `Konfirmasi semua (${pending.length})`}
            </button>
          )}
        </div>
        {pending.length === 0 ? <div className="review-clear"><span aria-hidden>✓</span><div><strong>Semua sudah beres</strong><p>Tidak ada ucapan yang menunggu.</p></div></div> : pending.map((transaction) => (
          <VoiceReviewCard key={transaction.id} transaction={transaction} catalog={catalog.filter((item) => item.active !== false)} onSaved={(next) => {
            setTransactions((current) => current.map((item) => item.id === next.id ? next : item));
          }} />
        ))}
      </section>

      {error && <p className="field-error card" role="alert">{error}</p>}
      <section className="confirm-close card stack">
        <div><div className="section-title" style={{ margin: 0 }}>2. Simpan Tutup Hari</div><p className="small muted">Anda tetap bisa memperbarui rekap jika masih ada transaksi menyusul.</p></div>
        <button className="btn btn-primary btn-block" type="button" onClick={() => setConfirming(true)}>
          {pending.length ? `Konfirmasi ${pending.length} catatan & Tutup hari` : "Simpan rekap Tutup Hari"}
        </button>
      </section>

      {confirming && (
        <div className="sheet-layer" role="presentation">
          <section className="confirm-dialog stack" role="dialog" aria-modal="true" aria-labelledby="confirm-close-title">
            <div><span className="eyebrow">Konfirmasi akhir</span><h2 id="confirm-close-title">Simpan rekap Tutup Hari?</h2></div>
            <p>Penjualan {rupiah(sales.reduce((sum, tx) => sum + tx.total, 0))} untuk hari ini akan disimpan sebagai rekap Tutup Hari.</p>
            {pending.length > 0 && <p className="warning-box">{pending.length} catatan suara yang belum dicek akan otomatis dikonfirmasi.</p>}
            {!draft.ready && <p className="warning-box">Ini penutupan lebih awal sebelum jam {profile.closingTime}.</p>}
            <button className="btn btn-primary btn-block" type="button" onClick={() => void doConfirm()}>Ya, simpan Tutup Hari</button>
            <button className="btn btn-ghost btn-block" type="button" onClick={() => setConfirming(false)}>Kembali cek</button>
          </section>
        </div>
      )}
      {toast.node}
    </div>
  );
}
