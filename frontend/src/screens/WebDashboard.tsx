"use client";
import { useEffect, useMemo, useState } from "react";
import { api, type Transaction } from "@/lib/api";
import { rupiah, shortRupiah, jam } from "@/lib/format";
import { addDays, analyze, countable, delta, demoTransactions, inPeriod, startOfDay, type Period } from "@/lib/analytics";
import { Icon, type IconName } from "@/components/web/icons";
import { appUrl } from "@/lib/hosts";
import { PaymentDonut } from "@/components/charts/PaymentDonut";

const MIN_REAL_SALES = 30;
const DAY_LABEL = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

/* Placeholder "photos": local emoji on a tinted disc, no external images. */
const FOOD: Record<string, [string, string]> = {
  rendang: ["🥩", "#f6d7c3"], "ayam-pop": ["🍗", "#fbe6c2"], "ayam-gulai": ["🍛", "#fde2b8"], "ayam-bakar": ["🍗", "#f5cfb5"],
  dendeng: ["🌶️", "#f9d0cc"], tunjang: ["🍲", "#f4dcc0"], "gulai-ikan": ["🐟", "#d6e7f5"], "telur-balado": ["🥚", "#fbd9d2"],
  "telur-dadar": ["🍳", "#fcefc2"], nasi: ["🍚", "#eef0f3"], perkedel: ["🥔", "#f3e6c9"], "daun-singkong": ["🥬", "#d9efd5"],
  "gulai-nangka": ["🥘", "#f6e3c0"], kerupuk: ["🍘", "#f3e7d3"], "kuah-gulai": ["🥣", "#f8e2bf"], "es-teh": ["🧋", "#f1dfcb"],
  "teh-hangat": ["🍵", "#e3ecd6"], "es-jeruk": ["🍊", "#fde3c4"], "air-mineral": ["💧", "#dcecf8"],
};
const food = (id?: string) => FOOD[id ?? ""] ?? ["🍽️", "#f1f1f4"];

function Food({ id, round }: { id?: string; round?: boolean }) {
  const [e, bg] = food(id);
  return <span className={`wd-food${round ? " round" : ""}`} style={{ background: bg }} aria-hidden>{e}</span>;
}

function weekOf(offset: number): Period {
  const today = startOfDay(new Date());
  const from = addDays(today, -today.getDay() + offset * 7); // Minggu
  return { from, to: addDays(from, 7) };
}

function Pct({ now, before }: { now: number; before: number }) {
  const d = delta(now, before);
  if (d === null) return <span className="wd-pct flat">baru</span>;
  return <span className={`wd-pct ${d >= 0 ? "up" : "down"}`}>{d >= 0 ? "+" : "−"}{Math.abs(d).toFixed(0)}%</span>;
}

function ArrowBtn({ href, label }: { href: string; label: string }) {
  return <a className="wd-arrow" href={href} aria-label={label}><Icon name="arrow" size={16} /></a>;
}

function PeriodSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="wd-period">
      <Icon name="calendar" size={16} />
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label="Pilih periode">
        <option value={0}>Minggu ini</option>
        <option value={-1}>Minggu lalu</option>
        <option value={-2}>2 minggu lalu</option>
      </select>
      <Icon name="chevron" size={16} />
    </label>
  );
}

export default function WebDashboard() {
  const [real, setReal] = useState<Transaction[] | null>(null);
  const [week, setWeek] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const demo = useMemo(() => demoTransactions(), []);

  useEffect(() => {
    let alive = true;
    const from = addDays(startOfDay(new Date()), -28);
    api.listTransactions({ from: from.toISOString(), limit: 5000 })
      .then((l) => { if (alive) setReal(l.filter((t) => !t.isDemo)); })
      .catch(() => { if (alive) setReal([]); });
    return () => { alive = false; };
  }, []);

  const isDemo = real !== null && real.filter((t) => t.type === "sale").length < MIN_REAL_SALES;
  const src = useMemo(() => (isDemo ? demo : real ?? []), [isDemo, demo, real]);

  const today = startOfDay(new Date());
  const pToday = { from: today, to: addDays(today, 1) };
  const pYest = { from: addDays(today, -1), to: today };
  const t0 = useMemo(() => analyze(src, pToday, "day"), [src, today.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const t1 = useMemo(() => analyze(src, pYest, "day"), [src, today.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const wp = useMemo(() => weekOf(week), [week]);
  const w = useMemo(() => analyze(src, wp, "day"), [src, wp]);
  const wPrev = useMemo(() => analyze(src, weekOf(week - 1), "day"), [src, week]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const p = { from: addDays(wp.from, i), to: addDays(wp.from, i + 1) };
    const sales = src.filter((t) => t.type === "sale" && countable(t) && inPeriod(t, p));
    const total = sales.reduce((s, t) => s + t.total, 0);
    const qris = sales.filter((t) => t.paymentMethod === "qris").reduce((s, t) => s + t.total, 0);
    return { i, total, qris, future: p.from > today };
  }), [src, wp, today.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const qtyOf = (a: ReturnType<typeof analyze>) => a.topMenu.reduce((s, m) => s + m.qty, 0);

  if (real === null) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 400 }} />;

  const selDay = sel ?? (week === 0 ? today.getDay() : days.reduce((a, b) => (b.total > a.total ? b : a)).i);
  const max = Math.max(1, ...days.map((d) => d.total));
  const step = Math.pow(10, Math.floor(Math.log10(max))) / 2 || 1;
  const top = Math.ceil(max / step) * step;
  const ticks = [1, 0.8, 0.6, 0.4, 0.2, 0].map((f) => f * top);

  const recent = src.filter((t) => t.type === "sale" && Date.parse(t.at) <= Date.now()).slice(0, 5);
  const topMenu = [...w.topMenu].filter((m) => m.name !== "Nasi Putih").sort((a, b) => b.qty - a.qty).slice(0, 5);
  const idByName = new Map(src.flatMap((t) => t.items.map((it) => [it.name, it.menuId] as const)));
  const pending = src.filter((t) => t.reviewStatus === "pending").length;

  const kpis: { icon: IconName; label: string; value: string; now: number; before: number; note: string; href: string }[] = [
    { icon: "coins", label: "Omzet hari ini", value: shortRupiah(t0.revenue), now: t0.revenue, before: t1.revenue, note: "vs kemarin", href: "/detail" },
    { icon: "receipt", label: "Pesanan hari ini", value: String(t0.count), now: t0.count, before: t1.count, note: "vs kemarin", href: "#aktivitas" },
    { icon: "wallet", label: "Laba bersih hari ini", value: shortRupiah(t0.profit), now: t0.profit, before: t1.profit, note: "vs kemarin", href: "/detail" },
  ];
  const biz: { icon: IconName; label: string; value: string; tone: string }[] = [
    { icon: "users", label: "Jumlah pelanggan (nota)", value: w.count.toLocaleString("id-ID"), tone: "blue" },
    { icon: "receipt", label: "Total pesanan (porsi)", value: qtyOf(w).toLocaleString("id-ID"), tone: "peach" },
    { icon: "coins", label: "Rata-rata nilai pesanan", value: rupiah(w.avgTicket), tone: "mint" },
  ];

  return (
    <div className="wd-grid">
      <header className="wd-card wd-head">
        <div><h1>Dashboard</h1><p>Selamat datang kembali!</p></div>
        <div className="wd-head-actions">
          <a className="wd-icon-btn" href={appUrl("/owner")} aria-label={`${pending} catatan menunggu`}>
            <Icon name="bell" size={22} />{pending > 0 && <em>{pending > 9 ? "9+" : pending}</em>}
          </a>
          <a className="wd-icon-btn" href={appUrl("/settings")} aria-label="Pengaturan"><Icon name="gear" size={22} /></a>
        </div>
      </header>

      {isDemo && <p className="wd-demo" role="status"><b>Data contoh</b> — angka simulasi warung nasi padang. Mulai catat penjualan, nanti terisi data warungmu.</p>}

      <section id="ringkasan" className="wd-kpis">
        {kpis.map((k) => (
          <article key={k.label} className="wd-card wd-kpi">
            <div className="wd-kpi-top"><span className="wd-kpi-icon"><Icon name={k.icon} /></span><span>{k.label}</span><ArrowBtn href={k.href} label={`Detail ${k.label}`} /></div>
            <div className="wd-kpi-val"><b>{k.value}</b><Pct now={k.now} before={k.before} /><small>{k.note}</small></div>
          </article>
        ))}
      </section>

      <section className="wd-card wd-rev" aria-labelledby="rev-h">
        <div className="wd-card-head">
          <div><h2 id="rev-h">Total Omzet</h2><p>Ringkasan penjualan · {rupiah(w.revenue)} <Pct now={w.revenue} before={wPrev.revenue} /></p></div>
          <div className="wd-head-actions"><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /><ArrowBtn href="/detail" label="Analitik lengkap" /></div>
        </div>
        <div className="wd-chart">
          <div className="wd-yaxis">{ticks.map((t) => <span key={t}>{t ? shortRupiah(t) : "0"}</span>)}</div>
          <div className="wd-plot">
            {ticks.map((t) => <i key={t} className="wd-gridline" style={{ bottom: `calc(26px + (100% - 26px) * ${t / top})` }} />)}
            {days.map((d) => {
              const on = d.i === selDay;
              return (
                <button key={d.i} className={`wd-col${on ? " on" : ""}`} onClick={() => setSel(d.i)} aria-pressed={on} aria-label={`${DAY_LABEL[d.i]}: ${rupiah(d.total)}`}>
                  <span className="wd-bar" style={{ height: `${(d.total / top) * 100}%` }}>
                    {on && d.total > 0 && (
                      <>
                        <span className="wd-tip"><span><i className="dot a" />{rupiah(d.total)}</span><span><i className="dot b" />QRIS {rupiah(d.qris)}</span></span>
                        <span className="wd-seg" style={{ height: `${(d.qris / d.total) * 100}%` }} />
                      </>
                    )}
                  </span>
                  <small>{DAY_LABEL[d.i]}</small>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="wd-card wd-biz" aria-labelledby="biz-h">
        <div className="wd-card-head"><h2 id="biz-h">Data Usaha</h2><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /></div>
        {biz.map((b) => (
          <div key={b.label} className={`wd-tile ${b.tone}`}>
            <div className="wd-tile-top"><span>{b.label}</span><ArrowBtn href="/detail" label={`Detail ${b.label}`} /></div>
            <b><Icon name={b.icon} />{b.value}</b>
          </div>
        ))}
      </section>

      <section id="aktivitas" className="wd-card wd-act" aria-labelledby="act-h">
        <div className="wd-card-head"><h2 id="act-h">Aktivitas Terbaru</h2><ArrowBtn href="/detail#transaksi" label="Semua transaksi" /></div>
        <ul>
          {recent.map((t, i) => {
            const main = t.items.find((it) => it.menuId && it.menuId !== "nasi") ?? t.items[0];
            const wait = t.reviewStatus === "pending" || (isDemo && i % 3 === 1);
            return (
              <li key={t.id}>
                <Food id={main?.menuId} round />
                <div className="wd-act-body">
                  <b>{main?.name ?? "Pesanan"}{t.items.length > 1 ? ` +${t.items.length - 1} item` : ""}</b>
                  <span className="wd-meta"><span>{rupiah(t.total)}</span><span>#{t.id.slice(-4).toUpperCase()}</span><span><Icon name="clock" size={15} />{jam(t.at)}</span></span>
                </div>
                <span className={`wd-status ${wait ? "wait" : "done"}`}>{wait ? "Menunggu" : "Selesai"}</span>
              </li>
            );
          })}
          {recent.length === 0 && <li className="muted">Belum ada transaksi.</li>}
        </ul>
      </section>

      <section id="cara-bayar" className="wd-card wd-pay" aria-labelledby="pay-h">
        <div className="wd-card-head"><h2 id="pay-h">Cara Bayar</h2></div>
        <PaymentDonut payment={w.payment} size={170} />
      </section>

      <section id="menu-teratas" className="wd-card wd-top" aria-labelledby="top-h">
        <div className="wd-card-head"><h2 id="top-h">Menu Teratas</h2><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /></div>
        <ul>
          {topMenu.map((m) => (
            <li key={m.name}>
              <Food id={idByName.get(m.name)} />
              <span className="wd-top-name">{m.name}</span>
              <b>{Math.round(m.qty).toLocaleString("id-ID")}</b><small>pesanan</small>
            </li>
          ))}
          {topMenu.length === 0 && <li className="muted">Belum ada penjualan minggu ini.</li>}
        </ul>
      </section>
    </div>
  );
}
