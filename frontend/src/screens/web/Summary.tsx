"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { addDays, analyze, countable, delta, inPeriod, previousPeriod, startOfDay, type Period } from "@/lib/analytics";
import { localDateKey } from "@/lib/business-time";
import { rupiah } from "@/lib/format";
import { TYPE_LABEL, useWebData } from "@/lib/web-data";
import { PaymentDonut } from "@/components/charts/PaymentDonut";

const PRESETS = { today: "Hari ini", yesterday: "Kemarin", week: "7 hari", month: "30 hari", thisMonth: "Bulan ini" } as const;
type P = keyof typeof PRESETS;

function periodOf(p: string | null, from: string | null, to: string | null): { period: Period; key: P | "custom" } {
  const today = startOfDay(new Date());
  if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    const f = new Date(`${from}T00:00:00`), t = addDays(new Date(`${to}T00:00:00`), 1);
    if (t > f) return { period: { from: f, to: t }, key: "custom" };
  }
  switch (p) {
    case "today": return { period: { from: today, to: addDays(today, 1) }, key: "today" };
    case "yesterday": return { period: { from: addDays(today, -1), to: today }, key: "yesterday" };
    case "month": return { period: { from: addDays(today, -29), to: addDays(today, 1) }, key: "month" };
    case "thisMonth": return { period: { from: new Date(today.getFullYear(), today.getMonth(), 1), to: addDays(today, 1) }, key: "thisMonth" };
    default: return { period: { from: addDays(today, -6), to: addDays(today, 1) }, key: "week" };
  }
}

function Delta({ now, before, invert }: { now: number; before: number; invert?: boolean }) {
  const d = delta(now, before);
  if (d === null) return <span className="wd-pct flat">baru</span>;
  const good = invert ? d <= 0 : d >= 0;
  return <span className={`wd-pct ${good ? "up" : "down"}`}>{d >= 0 ? "+" : "−"}{Math.abs(d).toFixed(0)}%</span>;
}

export default function Summary() {
  const params = useSearchParams();
  const router = useRouter();
  const { loading, isDemo, txs } = useWebData();
  const { period, key } = periodOf(params.get("p"), params.get("from"), params.get("to"));
  const prev = previousPeriod(period);
  const cur = useMemo(() => analyze(txs, period, "day"), [txs, period.from.getTime(), period.to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => analyze(txs, prev, "day"), [txs, prev.from.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const byType = useMemo(() => {
    const m = { staff_meal: 0, belanja_modal: 0, operasional: 0 };
    for (const t of txs) if (t.type !== "sale" && countable(t) && inPeriod(t, period)) m[t.type] += t.total;
    return m;
  }, [txs, period.from.getTime(), period.to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 400 }} />;
  const range = `from=${localDateKey(period.from)}&to=${localDateKey(addDays(period.to, -1))}`;
  const label = `${period.from.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} – ${addDays(period.to, -1).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}`;
  const margin = cur.revenue ? (cur.profit / cur.revenue) * 100 : 0;
  const rows: { label: string; value: number; href: string; neg?: boolean }[] = [
    { label: "Omzet penjualan", value: cur.revenue, href: `/transaksi?${range}&type=sale` },
    { label: TYPE_LABEL.belanja_modal, value: byType.belanja_modal, href: `/transaksi?${range}&type=belanja_modal`, neg: true },
    { label: TYPE_LABEL.operasional, value: byType.operasional, href: `/transaksi?${range}&type=operasional`, neg: true },
    { label: TYPE_LABEL.staff_meal, value: byType.staff_meal, href: `/transaksi?${range}&type=staff_meal`, neg: true },
  ];

  return (
    <>
      <header className="wd-card wd-head">
        <div><h1>Ringkasan</h1><p>Laba rugi sederhana · {label}</p></div>
        <div className="wd-seg-ctl" role="group" aria-label="Periode">
          {(Object.keys(PRESETS) as P[]).map((p) => <button key={p} className={key === p ? "on" : ""} aria-pressed={key === p} onClick={() => router.replace(`?p=${p}`, { scroll: false })}>{PRESETS[p]}</button>)}
        </div>
      </header>
      {isDemo && <p className="wd-demo" role="status"><b>Data contoh</b> — angka simulasi. <Link href="/bantuan#data-contoh">Kenapa?</Link></p>}

      <section className="wd-kpis">
        {[
          { l: "Omzet", v: cur.revenue, b: before.revenue },
          { l: "Pengeluaran", v: cur.expenses, b: before.expenses, inv: true },
          { l: "Laba bersih", v: cur.profit, b: before.profit },
        ].map((k) => (
          <article key={k.l} className="wd-card wd-kpi">
            <div className="wd-kpi-top"><span>{k.l}</span></div>
            <div className="wd-kpi-val"><b>{rupiah(k.v)}</b><Delta now={k.v} before={k.b} invert={k.inv} /><small>vs periode sebelumnya</small></div>
          </article>
        ))}
      </section>

      <div className="wd-two">
        <section className="wd-card" aria-labelledby="pl-h">
          <div className="wd-card-head"><h2 id="pl-h">Laba rugi</h2><Link className="wd-link" href={`/detail?${range}`}>Analitik lengkap →</Link></div>
          <table className="wd-table compact pl">
            <tbody>
              {rows.map((r) => <tr key={r.label}><td><Link href={r.href}>{r.label}</Link></td><td className="num">{r.neg ? "−" : ""}{rupiah(r.value)}</td></tr>)}
            </tbody>
            <tfoot><tr><td>Laba bersih <small>(margin {margin.toFixed(0)}%)</small></td><td className="num">{rupiah(cur.profit)}</td></tr></tfoot>
          </table>
          <dl className="wd-dl">
            <dt>Nota penjualan</dt><dd><Link href={`/transaksi?${range}&type=sale`}>{cur.count.toLocaleString("id-ID")}</Link></dd>
            <dt>Rata-rata nota</dt><dd>{rupiah(cur.avgTicket)}</dd>
            <dt>Belanja dari foto nota</dt><dd>{rupiah(cur.receiptExpense)}</dd>
          </dl>
        </section>
        <section className="wd-card wd-pay" aria-labelledby="pay2-h">
          <div className="wd-card-head"><h2 id="pay2-h">Cara bayar</h2></div>
          <PaymentDonut payment={cur.payment} size={170} />
        </section>
      </div>
    </>
  );
}
