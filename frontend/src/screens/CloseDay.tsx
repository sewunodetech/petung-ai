"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { VoiceReviewCard } from "@/components/VoiceReviewCard";
import { useToast } from "@/components/Toast";
import { api, type MenuItem, type Transaction } from "@/lib/api";
import {
  buildCloseSnapshot, businessDateForInstant, businessInterval, confirmClose, countsInSummary, ensureCloseDraft, getCloseDrafts, getCloseSnapshots,
  needsVoiceReview, saveCloseDraft, type CloseDraft, type CloseSnapshot, type StockCount,
} from "@/lib/closing";
import { rupiah, tanggal } from "@/lib/format";
import { getCatalog, getStoreProfile, hydrateCatalogFromServer, type StoreProfile } from "@/lib/store";

const EMPTY_STOCK: StockCount = { opening: null, restock: null, physicalClosing: null };

function numberValue(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits === "") return null;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : null;
}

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
      const interval = businessInterval(nextDraft.businessDate, nextProfile);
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
  const relevantCatalog = useMemo(() => catalog.filter((menu) => menu.active !== false || transactions.some((tx) => tx.items.some((line) => line.menuId === menu.id))), [catalog, transactions]);
  const qty = (menuId: string, list: Transaction[]) => list.reduce((sum, tx) => sum + tx.items.filter((line) => line.menuId === menuId).reduce((lineSum, line) => lineSum + line.qty, 0), 0);

  const updateStock = (menuId: string, key: keyof StockCount, value: number | null) => {
    if (!draft) return;
    const next = { ...draft, stock: { ...draft.stock, [menuId]: { ...(draft.stock[menuId] ?? EMPTY_STOCK), [key]: value } } };
    setDraft(next);
    saveCloseDraft(next);
  };

  const confirmAllPending = async () => {
    if (!pending.length || confirmingAll) return;
    setConfirmingAll(true);
    try {
      const updated = new Map<string, Transaction>();
      for (const tx of pending) {
        if (!tx.items.length) continue;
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

  const copySnapshot = async (snap: CloseSnapshot) => {
    const lines = [
      `*Tutup Hari ${snap.storeName} · ${tanggal(snap.openedAt)}*`,
      `Penjualan: ${rupiah(snap.revenue)} (${snap.saleCount} transaksi)`,
      ...(snap.staffMealValue > 0 ? [`Konsumsi karyawan: ${rupiah(snap.staffMealValue)}`] : []),
      ...(tunaiTotal > 0 || qrisTotal > 0 ? [`Tunai: ${rupiah(tunaiTotal)} · QRIS: ${rupiah(qrisTotal)}`] : []),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.show("Rekap disalin ke clipboard");
    } catch {
      toast.show("Gagal menyalin otomatis");
    }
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
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-soft" style={{ flex: 1 }} onClick={() => void copySnapshot(snapshot)}>Salin rekap WA</button>
            <button type="button" className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setReopening(true)}>Perbarui rekap</button>
          </div>
        </section>
        <section className="card stack">
          <div className="section-title">Rekap stok tersimpan</div>
          {snapshot.items.filter((item) => item.sold || item.otherOut || item.opening !== null || item.physicalClosing !== null).map((item) => (
            <div className="snapshot-row" key={item.menuId}>
              <strong>{item.name}</strong>
              <span className="small muted">Terjual {item.sold} · Lainnya {item.otherOut} · Fisik {item.physicalClosing ?? "belum diisi"}</span>
              {item.discrepancy !== null && <span className={`small bold ${item.discrepancy === 0 ? "success-text" : "warning-text"}`}>Selisih {item.discrepancy > 0 ? "+" : ""}{item.discrepancy}</span>}
            </div>
          ))}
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
          <p>{profile.openingTime}–{profile.closingTime}{!draft.ready ? " · Hari usaha masih berjalan" : " · Siap diperiksa"}</p>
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

      <section className="card stack">
        <div>
          <div className="section-title" style={{ margin: 0 }}>2. Cek stok per menu (opsional)</div>
          <p className="small muted">Isi seperlunya untuk menu yang ingin dipantau. Boleh dikosongkan.</p>
        </div>
        <div className="stock-legend small muted"><span>Awal</span><span>Tambah</span><span>Fisik akhir</span></div>
        <div className="stock-list">
          {relevantCatalog.map((menu) => {
            const sold = qty(menu.id, sales);
            const otherOut = qty(menu.id, staff);
            const stock = draft.stock[menu.id] ?? EMPTY_STOCK;
            const estimate = stock.opening === null ? null : stock.opening + (stock.restock ?? 0) - sold - otherOut;
            const discrepancy = estimate === null || stock.physicalClosing === null ? null : stock.physicalClosing - estimate;
            return (
              <article className="stock-row" key={menu.id}>
                <div className="row between stock-heading"><strong>{menu.name}</strong><span className="small muted">Terjual {sold} · lainnya {otherOut}</span></div>
                <div className="stock-inputs">
                  {(["opening", "restock", "physicalClosing"] as const).map((key) => (
                    <div key={key}>
                      <label className="sr-only" htmlFor={`stock-${menu.id}-${key}`}>{key === "opening" ? "Stok awal" : key === "restock" ? "Tambah stok" : "Stok fisik akhir"} {menu.name}</label>
                      <input
                        id={`stock-${menu.id}-${key}`} className="field" type="text" inputMode="numeric" pattern="[0-9]*" placeholder="—"
                        value={stock[key] ?? ""} onChange={(event) => updateStock(menu.id, key, numberValue(event.target.value))}
                      />
                    </div>
                  ))}
                </div>
                <div className="row between small">
                  <span className="muted">Perkiraan akhir: {estimate ?? "butuh stok awal"}</span>
                  {discrepancy !== null && <strong className={discrepancy === 0 ? "success-text" : "warning-text"}>Selisih {discrepancy > 0 ? "+" : ""}{discrepancy}</strong>}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {error && <p className="field-error card" role="alert">{error}</p>}
      <section className="confirm-close card stack">
        <div><div className="section-title" style={{ margin: 0 }}>3. Simpan Tutup Hari</div><p className="small muted">Selisih stok tidak mengubah penjualan. Anda tetap bisa memperbarui rekap jika masih ada transaksi menyusul.</p></div>
        <button className="btn btn-primary btn-block" type="button" onClick={() => setConfirming(true)}>
          {pending.length ? `Konfirmasi ${pending.length} catatan & Tutup hari` : "Simpan rekap Tutup Hari"}
        </button>
      </section>

      {confirming && (
        <div className="sheet-layer" role="presentation">
          <section className="confirm-dialog stack" role="dialog" aria-modal="true" aria-labelledby="confirm-close-title">
            <div><span className="eyebrow">Konfirmasi akhir</span><h2 id="confirm-close-title">Simpan rekap Tutup Hari?</h2></div>
            <p>Penjualan {rupiah(sales.reduce((sum, tx) => sum + tx.total, 0))} dan stok yang diisi akan disimpan.</p>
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
