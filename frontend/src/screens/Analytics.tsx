"use client";
import { useEffect, useMemo, useState } from "react";
import { storeSeed, useActiveStoreId } from "@/lib/active-store";
import { OmzetChart } from "@/components/charts/OmzetChart";
import { api, type Transaction } from "@/lib/api";
import { rupiah, shortRupiah, jam } from "@/lib/format";
import {
  addDays, analyze, autoGrain, delta, demoOptionsFor, demoTransactions, previousPeriod, startOfDay,
  type Grain, type Period,
} from "@/lib/analytics";
import { PaymentDonut } from "@/components/charts/PaymentDonut";
import { localDateKey } from "@/lib/business-time";

type Preset = "7" | "30" | "90" | "custom";
type Mode = "auto" | "real" | "demo";

const MIN_REAL_SALES = 30;
const SOURCE_LABEL = { voice: "Suara", kasir: "Kasir (ketuk)", receipt: "Foto nota", manual: "Manual" } as const;
const TYPE_LABEL = { sale: "Jual", staff_meal: "Makan karyawan", belanja_modal: "Belanja", operasional: "Operasional" } as const;
const TYPE_TAG = { sale: "tag-sale", staff_meal: "tag-staff", belanja_modal: "tag-bahan", operasional: "tag-ops" } as const;
const GRAIN_LABEL: Record<Grain, string> = { day: "Harian", week: "Mingguan", month: "Bulanan" };

function presetPeriod(days: number): Period {
  const to = addDays(startOfDay(new Date()), 1);
  return { from: addDays(to, -days), to };
}

function Delta({ now, before, invert }: { now: number; before: number; invert?: boolean }) {
  const d = delta(now, before);
  if (d === null) return <span className="ana-delta flat">belum ada pembanding</span>;
  const up = d >= 0;
  const good = invert ? !up : up;
  return (
    <span className={`ana-delta ${Math.abs(d) < 0.5 ? "flat" : good ? "up" : "down"}`}>
      {up ? "▲" : "▼"} {Math.abs(d).toFixed(1).replace(".", ",")}% <span className="muted">vs periode lalu</span>
    </span>
  );
}

export default function Analytics() {
  const [preset, setPreset] = useState<Preset>("30");
  const [custom, setCustom] = useState(() => ({ from: localDateKey(addDays(new Date(), -13)), to: localDateKey(new Date()) }));
  const [grain, setGrain] = useState<Grain | "auto">("auto");
  const [mode, setMode] = useState<Mode>("auto");
  const [real, setReal] = useState<Transaction[] | null>(null);
  const [error, setError] = useState("");
  const storeId = useActiveStoreId();
  const demo = useMemo(() => demoTransactions(new Date(), 120, demoOptionsFor(storeSeed(storeId ?? "default"))), [storeId]);

  const period: Period = useMemo(() => {
    if (preset !== "custom") return presetPeriod(Number(preset));
    const from = new Date(`${custom.from}T00:00:00`);
    const to = addDays(new Date(`${custom.to}T00:00:00`), 1);
    return to > from ? { from, to } : { from, to: addDays(from, 1) };
  }, [preset, custom]);
  const prev = useMemo(() => previousPeriod(period), [period]);
  const g: Grain = grain === "auto" ? autoGrain(period) : grain;

  useEffect(() => {
    let alive = true;
    setError("");
    if (!storeId) return;
    setReal(null);
    api.listTransactions({ storeId, from: prev.from.toISOString(), to: period.to.toISOString(), limit: 5000 })
      .then((list) => { if (alive) setReal(list.filter((t) => !t.isDemo)); })
      .catch((e: Error) => { if (alive) { setReal([]); setError(e.message || "Gagal memuat transaksi"); } });
    return () => { alive = false; };
  }, [prev.from, period.to, storeId]);

  // deep links from the web dashboard: ?range=7|30|90 or ?from=YYYY-MM-DD&to=YYYY-MM-DD, plus #section
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const range = q.get("range");
    const from = q.get("from"), to = q.get("to");
    if (range === "7" || range === "30" || range === "90") setPreset(range);
    else if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) { setCustom({ from, to }); setPreset("custom"); }
  }, []);
  const loaded = real !== null;
  useEffect(() => {
    if (!loaded || !window.location.hash) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [loaded]);

  const realSales = real ? analyze(real, period, g).count : 0;
  const useDemo = mode === "demo" || (mode === "auto" && real !== null && realSales < MIN_REAL_SALES);
  const source = useDemo ? demo : real ?? [];
  const cur = useMemo(() => analyze(source, period, g), [source, period, g]);
  const before = useMemo(() => analyze(source, prev, g), [source, prev, g]);

  if (real === null && !useDemo) return <div className="skeleton" aria-label="Memuat" />;

  const maxBucket = Math.max(1, ...cur.buckets.map((b) => b.revenue));
  const hours = cur.byHour.map((c, h) => ({ h, c, rev: cur.revenueByHour[h] })).filter((x) => x.h >= 6 && x.h <= 22);
  const maxHour = Math.max(1, ...hours.map((x) => x.c));
  const peak = hours.reduce((a, b) => (b.c > a.c ? b : a), hours[0]);
  const top = cur.topMenu.slice(0, 8);
  const maxMenu = Math.max(1, ...top.map((m) => m.revenue));
  const srcTotal = Object.values(cur.sources).reduce((s, n) => s + n, 0) || 1;
  const recent = source.filter((t) => Date.parse(t.at) < period.to.getTime()).slice(0, 12);
  const days = Math.max(1, Math.round((period.to.getTime() - period.from.getTime()) / 86_400_000));

  return (
    <div className="ana">
      {useDemo && (
        <div className="ana-demo" role="status">
          <b>Data contoh</b>: angka di bawah adalah simulasi warung nasi padang, bukan data warungmu.
          {real && realSales > 0 ? ` Data asli baru ${realSales} penjualan di periode ini.` : " Mulai catat penjualan, nanti laporan ini terisi sendiri."}
        </div>
      )}
      {error && !useDemo && <p className="field-error">{error}</p>}

      <section className="ana-filters card">
        <div className="seg" role="tablist" aria-label="Rentang tanggal">
          {(["7", "30", "90", "custom"] as Preset[]).map((p) => (
            <button key={p} className={preset === p ? "on" : ""} onClick={() => setPreset(p)}>
              {p === "custom" ? "Pilih tanggal" : `${p} hari`}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="ana-dates">
            <label><span className="field-label">Dari</span><input type="date" className="field" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label>
            <label><span className="field-label">Sampai</span><input type="date" className="field" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label>
          </div>
        )}
        <div className="ana-filter-row">
          <select className="field" value={grain} onChange={(e) => setGrain(e.target.value as Grain | "auto")} aria-label="Kelompokkan per">
            <option value="auto">Otomatis ({GRAIN_LABEL[autoGrain(period)]})</option>
            <option value="day">Per hari</option>
            <option value="week">Per minggu</option>
            <option value="month">Per bulan</option>
          </select>
          <select className="field" value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="Sumber data">
            <option value="auto">Data: otomatis</option>
            <option value="real">Data warung saja</option>
            <option value="demo">Data contoh</option>
          </select>
        </div>
      </section>

      <section id="ringkasan" className="ana-kpis">
        <div className="card ana-kpi ana-kpi-main">
          <span className="ana-kpi-label">Omzet</span>
          <b>{rupiah(cur.revenue)}</b>
          <Delta now={cur.revenue} before={before.revenue} />
          <span className="small muted">≈ {rupiah(cur.revenue / days)} per hari</span>
        </div>
        <div className="card ana-kpi">
          <span className="ana-kpi-label">Transaksi</span>
          <b>{cur.count.toLocaleString("id-ID")}</b>
          <Delta now={cur.count} before={before.count} />
        </div>
        <div className="card ana-kpi">
          <span className="ana-kpi-label">Rata-rata per nota</span>
          <b>{rupiah(cur.avgTicket)}</b>
          <Delta now={cur.avgTicket} before={before.avgTicket} />
        </div>
        <div className="card ana-kpi">
          <span className="ana-kpi-label">Laba bersih</span>
          <b className={cur.profit < 0 ? "neg" : ""}>{rupiah(cur.profit)}</b>
          <Delta now={cur.profit} before={before.profit} />
          <span className="small muted">Biaya {rupiah(cur.expenses)}</span>
        </div>
      </section>

      <section id="tren" className="card ana-wide">
        <div className="row between"><h2 className="section-title">Omzet {GRAIN_LABEL[g].toLowerCase()}</h2><span className="small muted">periode lalu {shortRupiah(before.revenue)}</span></div>
        <OmzetChart ariaLabel={`Omzet ${GRAIN_LABEL[g].toLowerCase()}`} data={cur.buckets.map((b) => ({
          key: b.key, label: b.label, value: b.revenue, note: `${b.count} transaksi`,
          title: g === "day" ? b.start.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
            : g === "week" ? `Minggu mulai ${b.start.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}`
            : b.start.toLocaleDateString("id-ID", { month: "long", year: "numeric" }),
        }))} />
        <p className="small muted">Tertinggi: {shortRupiah(maxBucket)} · {cur.buckets.length} {g === "day" ? "hari" : g === "week" ? "minggu" : "bulan"}</p>
      </section>

      <section id="menu" className="card">
        <h2 className="section-title">Menu terlaris</h2>
        <ol className="ana-rank">
          {top.map((m, i) => (
            <li key={m.name}>
              <div className="row between"><span><b>{i + 1}.</b> {m.name}</span><b>{shortRupiah(m.revenue)}</b></div>
              <div className="ana-meter"><span style={{ width: `${(m.revenue / maxMenu) * 100}%` }} /></div>
              <span className="small muted">{Math.round(m.qty).toLocaleString("id-ID")} porsi</span>
            </li>
          ))}
          {!top.length && <li className="muted">Belum ada penjualan.</li>}
        </ol>
      </section>

      <section id="jam" className="card">
        <h2 className="section-title">Jam ramai</h2>
        <div className="ana-hours">
          {hours.map((x) => (
            <div key={x.h} className={`ana-hour${x.h === peak?.h && x.c ? " peak" : ""}`} title={`${x.h}:00 · ${x.c} transaksi · ${rupiah(x.rev)}`}>
              <span style={{ height: `${(x.c / maxHour) * 100}%` }} />
              <small>{x.h}</small>
            </div>
          ))}
        </div>
        {peak?.c ? <p className="small"><b>Paling ramai jam {peak.h}.00 sampai {peak.h + 1}.00</b> · {Math.round(peak.c / days)} transaksi per hari. Siapkan lauk sebelum jam ini.</p> : null}
      </section>

      <section id="bayar" className="card">
        <h2 className="section-title">Cara bayar</h2>
        <PaymentDonut payment={cur.payment} />
      </section>

      <section id="sumber" className="card">
        <h2 className="section-title">Cara mencatat</h2>
        <ul className="ana-src">
          {(Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[]).map((k) => (
            <li key={k}>
              <div className="row between"><span>{SOURCE_LABEL[k]}</span><b>{cur.sources[k].toLocaleString("id-ID")}</b></div>
              <div className="ana-meter"><span className={`src-${k}`} style={{ width: `${(cur.sources[k] / srcTotal) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
        <p className="small muted">{Math.round((cur.sources.voice / srcTotal) * 100)}% dicatat lewat suara. Foto nota belanja: {rupiah(cur.receiptExpense)}.</p>
      </section>

      <section id="transaksi" className="card ana-wide">
        <h2 className="section-title">Transaksi terakhir</h2>
        <div className="ana-table-wrap">
          <table className="ana-table">
            <thead><tr><th>Waktu</th><th>Jenis</th><th>Isi</th><th>Bayar</th><th className="num">Total</th></tr></thead>
            <tbody>
              {recent.map((t) => (
                <tr key={t.id}>
                  <td><b>{jam(t.at)}</b><br /><span className="small muted">{new Date(t.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}</span></td>
                  <td><span className={`tag ${TYPE_TAG[t.type]}`}>{TYPE_LABEL[t.type]}</span><br /><span className="small muted">{SOURCE_LABEL[t.source]}</span></td>
                  <td className="ana-items">{t.items.map((it) => `${it.qty} ${it.name}`).join(", ")}</td>
                  <td>{t.paymentMethod === "qris" ? "QRIS" : t.paymentMethod === "tunai" ? "Tunai" : "Tidak dicatat"}</td>
                  <td className="num"><b>{rupiah(t.total)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!recent.length && <p className="muted">Belum ada transaksi.</p>}
        </div>
      </section>
    </div>
  );
}
