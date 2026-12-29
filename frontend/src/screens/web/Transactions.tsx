"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, type Transaction, type TxType } from "@/lib/api";
import { addDays } from "@/lib/analytics";
import { localDateKey } from "@/lib/business-time";
import { jam, rupiah } from "@/lib/format";
import { invalidateWebData, shortId, SOURCE_LABEL, TYPE_LABEL, useWebData } from "@/lib/web-data";
import { Icon } from "@/components/web/icons";

const PAGE = 50;
const KEYS = ["q", "type", "pay", "status", "date", "from", "to"] as const;
type Filters = Record<(typeof KEYS)[number], string>;

const statusOf = (t: Transaction) => (t.reviewStatus === "pending" ? "pending" : t.reviewStatus === "discarded" ? "discarded" : "done");
const STATUS_LABEL = { pending: "Menunggu", discarded: "Dibuang", done: "Selesai" } as const;
const tanggalJam = (iso: string) => new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function matches(t: Transaction, f: Filters) {
  if (f.type && t.type !== f.type) return false;
  if (f.pay && (t.paymentMethod ?? "other") !== f.pay) return false;
  if (f.status && statusOf(t) !== f.status) return false;
  const key = localDateKey(new Date(t.at));
  if (f.date && key !== f.date) return false;
  if (f.from && key < f.from) return false;
  if (f.to && key > f.to) return false;
  if (f.q) {
    const q = f.q.toLowerCase();
    const hay = [t.id, shortId(t.id), t.note, t.transcript, t.batchSummary, ...t.items.map((i) => i.name)].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export default function Transactions() {
  const params = useSearchParams();
  const router = useRouter();
  const { loading, isDemo, txs } = useWebData();
  const f = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? ""])) as Filters, [params]);
  const openId = params.get("id");
  const [q, setQ] = useState(f.q);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setQ(f.q), [f.q]);

  const setParams = (patch: Partial<Filters & { id: string }>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (patch.date) { next.delete("from"); next.delete("to"); }
    if (patch.from !== undefined || patch.to !== undefined) next.delete("date");
    setShown(PAGE);
    router.replace(`?${next.toString()}`, { scroll: false });
  };
  // debounce the free-text search into the URL
  useEffect(() => {
    if (q === f.q) return;
    const t = setTimeout(() => setParams({ q }), 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => txs.filter((t) => Date.parse(t.at) <= Date.now() && matches(t, f)), [txs, f]);
  const sales = rows.filter((t) => t.type === "sale" && statusOf(t) === "done").reduce((s, t) => s + t.total, 0);
  const costs = rows.filter((t) => t.type !== "sale" && statusOf(t) === "done").reduce((s, t) => s + t.total, 0);
  const detail = openId ? txs.find((t) => t.id === openId) : undefined;
  const active = KEYS.some((k) => f[k]);
  const today = localDateKey(new Date());

  if (loading) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 400 }} />;

  return (
    <>
      <header className="wd-card wd-head">
        <div><h1>Transaksi</h1><p>Cari, saring, dan cek setiap catatan penjualan & pengeluaran</p></div>
      </header>
      {isDemo && <p className="wd-demo" role="status"><b>Data contoh</b>: transaksi simulasi. Mulai catat penjualan di aplikasi, nanti tabel ini berisi data warungmu.</p>}

      <section className="wd-card wd-filters" aria-label="Filter transaksi">
        <label className="wd-search"><Icon name="search" size={18} /><input type="search" placeholder="Cari menu, ID, catatan…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari transaksi" /></label>
        <select value={f.type} onChange={(e) => setParams({ type: e.target.value })} aria-label="Jenis">
          <option value="">Semua jenis</option>
          {(Object.keys(TYPE_LABEL) as TxType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
        </select>
        <select value={f.pay} onChange={(e) => setParams({ pay: e.target.value })} aria-label="Cara bayar">
          <option value="">Semua cara bayar</option><option value="tunai">Tunai</option><option value="qris">QRIS</option><option value="other">Tidak dicatat</option>
        </select>
        <select value={f.status} onChange={(e) => setParams({ status: e.target.value })} aria-label="Status">
          <option value="">Semua status</option><option value="done">Selesai</option><option value="pending">Menunggu dicek</option><option value="discarded">Dibuang</option>
        </select>
        <select value={f.date ? (f.date === today ? "today" : "day") : f.from ? "range" : ""} aria-label="Tanggal" onChange={(e) => {
          const v = e.target.value;
          if (v === "today") setParams({ date: today });
          else if (v === "7") setParams({ from: localDateKey(addDays(new Date(), -6)), to: today, date: "" });
          else if (v === "30") setParams({ from: localDateKey(addDays(new Date(), -29)), to: today, date: "" });
          else if (v === "") setParams({ date: "", from: "", to: "" });
        }}>
          <option value="">Semua tanggal</option><option value="today">Hari ini</option><option value="7">7 hari terakhir</option><option value="30">30 hari terakhir</option>
          {f.date && f.date !== today && <option value="day">{f.date}</option>}
          {f.from && <option value="range">{f.from} sampai {f.to || "…"}</option>}
        </select>
        <label className="wd-date"><span>Dari</span><input type="date" value={f.from || f.date} onChange={(e) => setParams({ from: e.target.value, to: f.to || f.date || e.target.value })} /></label>
        <label className="wd-date"><span>Sampai</span><input type="date" value={f.to || f.date} onChange={(e) => setParams({ to: e.target.value, from: f.from || f.date || e.target.value })} /></label>
        {active && <button className="wd-btn ghost" onClick={() => { setQ(""); router.replace("?", { scroll: false }); }}>Reset filter</button>}
      </section>

      <section className="wd-card wd-table-card" aria-label="Daftar transaksi">
        <p className="wd-table-sum"><b>{rows.length.toLocaleString("id-ID")}</b> transaksi · penjualan <b>{rupiah(sales)}</b> · pengeluaran <b>{rupiah(costs)}</b></p>
        <div className="wd-table-wrap">
          <table className="wd-table">
            <thead><tr><th>Waktu</th><th>ID</th><th>Jenis</th><th>Item</th><th>Bayar</th><th>Sumber</th><th>Status</th><th className="num">Total</th></tr></thead>
            <tbody>
              {rows.slice(0, shown).map((t) => (
                <tr key={t.id} className={t.id === openId ? "on" : ""} onClick={() => setParams({ id: t.id })} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setParams({ id: t.id })} aria-label={`Buka ${shortId(t.id)}`}>
                  <td>{tanggalJam(t.at)}</td>
                  <td className="mono">{shortId(t.id)}</td>
                  <td><span className={`wd-type ${t.type}`}>{TYPE_LABEL[t.type]}</span></td>
                  <td className="items">{t.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</td>
                  <td>{t.paymentMethod === "qris" ? "QRIS" : t.paymentMethod === "tunai" ? "Tunai" : "Tidak dicatat"}</td>
                  <td>{SOURCE_LABEL[t.source]}</td>
                  <td><span className={`wd-status ${statusOf(t) === "pending" ? "wait" : statusOf(t) === "discarded" ? "off" : "done"}`}>{STATUS_LABEL[statusOf(t)]}</span></td>
                  <td className="num">{rupiah(t.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="wd-empty">Tidak ada transaksi yang cocok dengan filter ini.</p>}
        </div>
        {rows.length > shown && <button className="wd-btn" onClick={() => setShown(shown + PAGE)}>Tampilkan {Math.min(PAGE, rows.length - shown)} lagi ({rows.length - shown} tersisa)</button>}
      </section>

      {openId && <Detail tx={detail} isDemo={isDemo} onClose={() => setParams({ id: "" })} />}
    </>
  );
}

function Detail({ tx, isDemo, onClose }: { tx?: Transaction; isDemo: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => { setMsg(""); setConfirmDel(false); }, [tx?.id]);

  const run = async (label: string, fn: () => Promise<unknown>, close = false) => {
    setBusy(true); setMsg("");
    try { await fn(); invalidateWebData(); setMsg(label); if (close) onClose(); }
    catch (e) { setMsg(`Gagal: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const editable = tx && !tx.isDemo && !isDemo;

  return (
    <div className="wd-drawer-bg" onClick={onClose}>
      <aside className="wd-card wd-drawer" role="dialog" aria-modal="true" aria-label="Detail transaksi" onClick={(e) => e.stopPropagation()}>
        <div className="wd-card-head"><h2>{tx ? `Transaksi ${shortId(tx.id)}` : "Transaksi"}</h2><button className="wd-icon-btn" onClick={onClose} aria-label="Tutup"><Icon name="close" /></button></div>
        {!tx ? <p className="wd-empty">Transaksi tidak ditemukan dalam 120 hari terakhir.</p> : (
          <>
            <dl className="wd-dl">
              <dt>Waktu</dt><dd>{new Date(tx.at).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, {jam(tx.at)}</dd>
              <dt>Jenis</dt><dd>{TYPE_LABEL[tx.type]}</dd>
              <dt>Status</dt><dd>{STATUS_LABEL[statusOf(tx)]}</dd>
              <dt>Bayar</dt><dd>{tx.paymentMethod === "qris" ? "QRIS" : tx.paymentMethod === "tunai" ? "Tunai" : "Tidak dicatat"}</dd>
              <dt>Sumber</dt><dd>{SOURCE_LABEL[tx.source]}</dd>
              <dt>ID</dt><dd className="mono">{tx.id}</dd>
            </dl>
            <table className="wd-table compact">
              <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Harga</th><th className="num">Subtotal</th></tr></thead>
              <tbody>{tx.items.map((i, n) => <tr key={n}><td>{i.name}</td><td className="num">{i.qty}{i.unit ? ` ${i.unit}` : ""}</td><td className="num">{rupiah(i.price)}</td><td className="num">{rupiah(i.qty * i.price)}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan={3}>Total</td><td className="num">{rupiah(tx.total)}</td></tr></tfoot>
            </table>
            {tx.batchSummary && <p><b>Ringkasan:</b> {tx.batchSummary}</p>}
            {tx.transcript && <p className="wd-quote">“{tx.transcript}”</p>}
            {tx.note && <p><b>Catatan:</b> {tx.note}</p>}
            {tx.unmatched?.length ? <p className="muted">Belum dikenali: {tx.unmatched.join(", ")}</p> : null}
            {editable ? (
              <div className="wd-actions">
                {tx.reviewStatus === "pending" && <>
                  <button className="wd-btn primary" disabled={busy} onClick={() => run("Transaksi dikonfirmasi dan masuk laporan.", () => api.updateTransaction(tx.id, { reviewStatus: "confirmed" }))}><Icon name="check" size={18} />Konfirmasi</button>
                  <button className="wd-btn" disabled={busy} onClick={() => run("Catatan dibuang dari laporan.", () => api.updateTransaction(tx.id, { reviewStatus: "discarded" }))}>Buang</button>
                </>}
                {tx.reviewStatus === "discarded" && <button className="wd-btn" disabled={busy} onClick={() => run("Catatan dipulihkan.", () => api.updateTransaction(tx.id, { reviewStatus: "confirmed" }))}>Pulihkan</button>}
                {confirmDel
                  ? <button className="wd-btn danger" disabled={busy} onClick={() => run("", () => api.deleteTransaction(tx.id), true)}>Ya, hapus permanen</button>
                  : <button className="wd-btn ghost danger-text" disabled={busy} onClick={() => setConfirmDel(true)}><Icon name="trash" size={18} />Hapus</button>}
              </div>
            ) : <p className="wd-pop-note">Data contoh tidak bisa diubah. <Link href="/bantuan#data-contoh">Kenapa?</Link></p>}
            {msg && <p role="status" className="wd-msg">{msg}</p>}
          </>
        )}
      </aside>
    </div>
  );
}
