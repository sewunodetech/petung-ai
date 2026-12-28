"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Summary, type SummaryRange } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { BarChart, SERIES } from "@/components/BarChart";
import { LoadMore, usePaged } from "@/components/LoadMore";
import { useToast } from "@/components/Toast";
import Link from "next/link";
import { ensureCloseDraft } from "@/lib/closing";
import { buildWhatsAppUrl, getStoreProfile } from "@/lib/store";
import { ensureFeatureAccess } from "@/lib/voucher-gate";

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

  const sendWhatsAppRecap = async () => {
    if (!data || !(await ensureFeatureAccess())) return;
    const url = buildWhatsAppUrl(buildWhatsAppSummary(data, storeName), getStoreProfile().whatsappNumber);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const exportCsv = async () => {
    if (!data || !(await ensureFeatureAccess())) return;
    downloadCsv(data, storeName);
  };

  return (
    <div className="stack">
      <Link href="/close" className={`report-action ${closeReady ? "is-ready" : ""}`}>
        <span className="report-action-icon" aria-hidden>✓</span>
        <span><strong>Tutup Hari</strong><small>{closeReady ? "Draf penutupan sudah siap direview" : "Buka kapan saja untuk review lebih awal"}</small></span>
        <span className="report-action-chevron" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M6 3.5L10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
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

          <div className="report-export-row">
            <button type="button" className="btn report-export-btn is-wa" aria-label="Kirim rekap ke WhatsApp" onClick={() => void sendWhatsAppRecap()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path fill="#25D366" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.2h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Z" />
                <path fill="#fff" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z" />
              </svg>
              <span>WhatsApp</span>
            </button>
            <button type="button" className="btn report-export-btn is-excel" aria-label="Unduh laporan CSV untuk Excel" onClick={() => void exportCsv()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
                <rect x="6" y="3" width="15" height="18" rx="2.5" fill="#21A366" />
                <path fill="#107C41" d="M13.5 3H18.5A2.5 2.5 0 0 1 21 5.5V9H13.5V3Z" />
                <path fill="#33C481" d="M13.5 9H21V15H13.5V9Z" />
                <path fill="#185C37" d="M6 15H21V18.5A2.5 2.5 0 0 1 18.5 21H8.5A2.5 2.5 0 0 1 6 18.5V15Z" />
                <rect x="2.5" y="6.5" width="11" height="11" rx="2.2" fill="#185C37" />
                <path stroke="#fff" strokeWidth="1.9" strokeLinecap="round" d="M5.7 9.4 10.3 14.6M10.3 9.4 5.7 14.6" />
              </svg>
              <span>Excel</span>
            </button>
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
