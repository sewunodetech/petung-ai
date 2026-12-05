"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Summary, type SummaryRange } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { BarChart, SERIES } from "@/components/BarChart";
import { LoadMore, usePaged } from "@/components/LoadMore";
import { useToast } from "@/components/Toast";
import Link from "next/link";
import { ensureCloseDraft } from "@/lib/closing";
import { getStoreProfile } from "@/lib/store";

function buildWhatsAppSummary(data: Summary, storeName: string): string {
  const period = data.range === "daily" ? "7 Hari Terakhir" : "2 Minggu Terakhir";
  const pb = data.totals.paymentBreakdown;
  const lines = [
    `*Laporan ${storeName || "Warung"} (${period})*`,
    `Pendapatan: ${rupiah(data.totals.revenue)} (${data.totals.saleCount} penjualan)`,
    `Belanja modal: ${rupiah(data.totals.belanjaModal)}`,
    `Operasional: ${rupiah(data.totals.operasional)}`,
    `*Laba bersih: ${rupiah(data.totals.profit)}*`,
  ];
  if (pb && (pb.tunai > 0 || pb.qris > 0)) {
    lines.push("", `Tunai: ${rupiah(pb.tunai)} · QRIS: ${rupiah(pb.qris)}${pb.other > 0 ? ` · Lainnya: ${rupiah(pb.other)}` : ""}`);
  }
  return lines.join("\n");
}

function downloadCsv(data: Summary, storeName: string) {
  const header = "Periode,Tanggal,Pendapatan,Belanja Modal,Operasional,Laba\n";
  const body = data.buckets.map((b) =>
    `"${b.label}","${b.start.slice(0, 10)}",${b.revenue},${b.belanjaModal},${b.operasional},${b.profit}`,
  ).join("\n");
  const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `laporan-${(storeName || "warung").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${data.range}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Dashboard() {
  const [range, setRange] = useState<SummaryRange>("daily");
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [closeReady, setCloseReady] = useState(false);
  const [demo, setDemo] = useState(false);
  const [storeName, setStoreName] = useState("");
  const toast = useToast();

  const load = useCallback(async (targetRange: SummaryRange) => {
    setData(null);
    setError("");
    try {
      const s = await api.getSummary(targetRange);
      setData(s);
    } catch (cause) {
      setError((cause as Error).message || "Gagal memuat laporan");
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [load, range]);

  useEffect(() => {
    const profile = getStoreProfile();
    setCloseReady(Boolean(ensureCloseDraft(new Date())?.ready));
    setDemo(!profile.onboardingComplete);
    setStoreName(profile.name);
  }, []);

  const today = data?.buckets[data.buckets.length - 1];
  const rows = usePaged(data ? [...data.buckets].reverse() : [], 8, 10);
  const pb = data?.totals.paymentBreakdown;

  const copyRecap = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(buildWhatsAppSummary(data, storeName));
      toast.show("Rekap disalin! Tinggal tempel ke WhatsApp");
    } catch {
      toast.show("Gagal menyalin otomatis");
    }
  };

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

      {error ? (
        <section className="card error-state">
          <strong>Laporan belum bisa dimuat</strong>
          <p className="small muted">{error}</p>
          <button type="button" className="btn btn-primary" onClick={() => void load(range)}>Coba lagi</button>
        </section>
      ) : !data ? <div className="skeleton" /> : (
        <>
          <div className="kpis">
            {SERIES.map((s) => (
              <div className={`kpi kpi-${s.key}`} key={s.key}>
                <div className="label"><span className="dot" style={{ background: s.color }} />{s.label}</div>
                <div className="value" style={s.key === "profit" && data.totals.profit < 0 ? { color: "var(--red)" } : undefined}>{rupiah(data.totals[s.key])}</div>
              </div>
            ))}
          </div>

          {pb && (pb.tunai > 0 || pb.qris > 0 || pb.other > 0) && (
            <section className="card stack" style={{ gap: 8 }}>
              <div className="section-title" style={{ margin: 0 }}>Pembayaran masuk</div>
              <div className="close-kpis">
                <div><span>Tunai (laci kas)</span><strong>{rupiah(pb.tunai)}</strong></div>
                <div><span>QRIS (rekening)</span><strong>{rupiah(pb.qris)}</strong></div>
              </div>
              {pb.other > 0 && <div className="small muted">Catatan suara tanpa metode bayar: {rupiah(pb.other)}</div>}
            </section>
          )}

          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-soft" style={{ flex: 1 }} onClick={copyRecap}>Salin rekap WA</button>
            <button type="button" className="btn btn-ghost" style={{ flex: 1 }} onClick={() => downloadCsv(data, storeName)}>Unduh CSV</button>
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
      {toast.node}
    </div>
  );
}
