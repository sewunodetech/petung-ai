"use client";
import { useEffect, useState } from "react";
import { api, type Summary, type SummaryRange } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { BarChart, SERIES } from "@/components/BarChart";
import { LoadMore, usePaged } from "@/components/LoadMore";
import Link from "next/link";
import { ensureCloseDraft } from "@/lib/closing";
import { getStoreProfile } from "@/lib/store";

export default function Dashboard() {
  const [range, setRange] = useState<SummaryRange>("daily");
  const [data, setData] = useState<Summary | null>(null);
  const [closeReady, setCloseReady] = useState(false);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    let live = true;
    setData(null);
    api.getSummary(range).then((s) => live && setData(s));
    return () => { live = false; };
  }, [range]);
  useEffect(() => {
    setCloseReady(Boolean(ensureCloseDraft(new Date())?.ready));
    setDemo(!getStoreProfile().onboardingComplete);
  }, []);

  const today = data?.buckets[data.buckets.length - 1];
  const rows = usePaged(data ? [...data.buckets].reverse() : [], 8, 10);

  return (
    <div className="stack">
      <Link href="/close" className={`report-action ${closeReady ? "is-ready" : ""}`}>
        <span className="report-action-icon" aria-hidden>✓</span>
        <span><strong>Tutup Hari / Cek stok</strong><small>{closeReady ? "Draf penutupan sudah siap direview" : "Buka kapan saja untuk review lebih awal"}</small></span>
        <span aria-hidden>›</span>
      </Link>
      {demo && <div className="demo-note">Mode demo · angka laporan berasal dari data contoh, bukan penutupan toko asli.</div>}
      <div className="row between" style={{ flexWrap: "wrap" }}>
        <div className="seg" role="radiogroup" aria-label="Periode">
          <button type="button" role="radio" aria-checked={range === "daily"} className={range === "daily" ? "on" : ""} onClick={() => setRange("daily")}>Harian (7 hari)</button>
          <button type="button" role="radio" aria-checked={range === "weekly"} className={range === "weekly" ? "on" : ""} onClick={() => setRange("weekly")}>Mingguan</button>
        </div>
        {data && <span className="small muted">{data.totals.saleCount} penjualan tercatat</span>}
      </div>

      {!data ? <div className="skeleton" /> : (
        <>
          <div className="kpis">
            {SERIES.map((s) => (
              <div className={`kpi kpi-${s.key}`} key={s.key}>
                <div className="label"><span className="dot" style={{ background: s.color }} />{s.label}</div>
                <div className="value" style={s.key === "profit" && data.totals.profit < 0 ? { color: "var(--red)" } : undefined}>{rupiah(data.totals[s.key])}</div>
              </div>
            ))}
          </div>

          <section className="card">
            <div className="row between" style={{ flexWrap: "wrap", marginBottom: 8 }}>
              <div className="section-title" style={{ margin: 0 }}>{range === "daily" ? "Per hari" : "Per minggu"}</div>
              <div className="row small" style={{ flexWrap: "wrap", gap: 12 }}>
                {SERIES.map((s) => <span key={s.key} className="row" style={{ gap: 4 }}><span className="dot" style={{ background: s.color }} />{s.label}</span>)}
              </div>
            </div>
            <BarChart data={data.buckets} />
          </section>

          <div className="stack" style={{ gap: 16 }}>
            <section className="card">
              <div className="section-title">Rincian</div>
              <div className="stack" style={{ gap: 0 }}>
                {rows.visible.map((b) => (
                  <div key={b.start} className="rincian">
                    <div className="row between">
                      <span className="bold">{b.label}</span>
                      <span className="bold" style={{ color: b.profit < 0 ? "var(--red)" : "var(--green)" }}>Laba {rupiah(b.profit)}</span>
                    </div>
                    <div className="row between small muted">
                      <span>Masuk {rupiah(b.revenue)}</span><span>Modal {rupiah(b.belanjaModal)}</span><span>Ops {rupiah(b.operasional)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <LoadMore hasMore={rows.hasMore} loading={rows.loading} rest={rows.rest} onMore={rows.more} />
            </section>
            {today && range === "daily" && (
              <section className="card stack">
                <div className="section-title" style={{ margin: 0 }}>Hari ini</div>
                <div className="row between"><span className="muted">Pendapatan</span><span className="bold">{rupiah(today.revenue)}</span></div>
                <div className="row between"><span className="muted">Belanja modal</span><span className="bold">{rupiah(today.belanjaModal)}</span></div>
                <div className="row between"><span className="muted">Operasional</span><span className="bold">{rupiah(today.operasional)}</span></div>
                <div className="row between" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}><span className="bold">Laba</span><span className="total" style={{ fontSize: 22 }}>{rupiah(today.profit)}</span></div>
                <p className="small muted" style={{ margin: 0 }}>Konsumsi karyawan periode ini {rupiah(data.totals.staffMeals)}, sudah masuk operasional.</p>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
