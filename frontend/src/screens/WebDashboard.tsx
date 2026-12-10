"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { rupiah, shortRupiah, jam } from "@/lib/format";
import { addDays, analyze, countable, delta, inPeriod, startOfDay, type Period } from "@/lib/analytics";
import { Icon, type IconName } from "@/components/web/icons";
import { useWebData, shortId, TYPE_LABEL } from "@/lib/web-data";
import { localDateKey } from "@/lib/business-time";
import { usePopover } from "@/components/web/usePopover";
import { PaymentDonut } from "@/components/charts/PaymentDonut";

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
  return <Link className="wd-arrow" href={href} aria-label={label} title={label}><Icon name="arrow" size={16} /></Link>;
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

function useStoreName(id: string) {
  const [name, setName] = useState("");
  useEffect(() => { let on = true; api.listStores().then((l) => on && setName(l.find((x) => x.id === id)?.name ?? "")).catch(() => undefined); return () => { on = false; }; }, [id]);
  return name;
}

export default function WebDashboard() {
  const { loading, isDemo, txs: src, real, storeId } = useWebData();
  const [week, setWeek] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const bell = usePopover();
  const storeName = useStoreName(storeId);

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
    return { i, total, qris, count: sales.length, key: localDateKey(p.from), future: p.from > today };
  }), [src, wp, today.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const qtyOf = (a: ReturnType<typeof analyze>) => a.topMenu.reduce((s, m) => s + m.qty, 0);

  if (loading) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 400 }} />;

  const selDay = sel ?? (week === 0 ? today.getDay() : days.reduce((a, b) => (b.total > a.total ? b : a)).i);
  const max = Math.max(1, ...days.map((d) => d.total));
  const step = Math.pow(10, Math.floor(Math.log10(max))) / 2 || 1;
  const top = Math.ceil(max / step) * step;
  const ticks = [1, 0.8, 0.6, 0.4, 0.2, 0].map((f) => f * top);

  const recent = src.filter((t) => t.type === "sale" && Date.parse(t.at) <= Date.now()).slice(0, 5);
  const topMenu = [...w.topMenu].filter((m) => m.name !== "Nasi Putih").sort((a, b) => b.qty - a.qty).slice(0, 5);
  const idByName = new Map(src.flatMap((t) => t.items.map((it) => [it.name, it.menuId] as const)));
  // notifications are always real: pending voice notes waiting for review
  const pendingTx = real.filter((t) => t.reviewStatus === "pending").sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const pending = pendingTx.length;
  const todayKey = localDateKey(today);

  const kpis: { icon: IconName; label: string; value: string; now: number; before: number; note: string; href: string }[] = [
    { icon: "coins", label: "Omzet hari ini", value: shortRupiah(t0.revenue), now: t0.revenue, before: t1.revenue, note: "vs kemarin", href: "/detail?range=7" },
    { icon: "receipt", label: "Pesanan hari ini", value: String(t0.count), now: t0.count, before: t1.count, note: "vs kemarin", href: `/transaksi?date=${todayKey}&type=sale` },
    { icon: "wallet", label: "Laba bersih hari ini", value: shortRupiah(t0.profit), now: t0.profit, before: t1.profit, note: "vs kemarin", href: "/ringkasan?p=today" },
  ];
  const wRange = `from=${localDateKey(wp.from)}&to=${localDateKey(addDays(wp.to, -1))}`;
  const biz: { icon: IconName; label: string; value: string; tone: string; href: string }[] = [
    { icon: "users", label: "Jumlah pelanggan (nota)", value: w.count.toLocaleString("id-ID"), tone: "blue", href: `/transaksi?${wRange}&type=sale` },
    { icon: "receipt", label: "Total pesanan (porsi)", value: qtyOf(w).toLocaleString("id-ID"), tone: "peach", href: `/ringkasan?${wRange}` },
    { icon: "coins", label: "Rata-rata nilai pesanan", value: rupiah(w.avgTicket), tone: "mint", href: `/ringkasan?${wRange}` },
  ];

  return (
    <div className="wd-grid">
      <header className="wd-card wd-head">
        <div><h1>Dashboard</h1><p>Selamat datang kembali! <span className="wd-head-store">· {storeName}</span></p></div>
        <div className="wd-head-actions">
          <div className="wd-pop-wrap" ref={bell.ref}>
            <button className="wd-icon-btn" onClick={bell.toggle} aria-haspopup="dialog" aria-expanded={bell.open} aria-label={`Notifikasi: ${pending} catatan menunggu`}>
              <Icon name="bell" size={22} />{pending > 0 && <em>{pending > 9 ? "9+" : pending}</em>}
            </button>
            {bell.open && (
              <div className="wd-pop right wd-notif" role="dialog" aria-label="Notifikasi">
                <b className="wd-pop-title">Perlu dicek ({pending})</b>
                {pendingTx.slice(0, 6).map((t) => (
                  <Link key={t.id} href={`/transaksi?id=${t.id}`} onClick={() => bell.setOpen(false)}>
                    <span className="wd-status wait">Menunggu</span>
                    <span className="wd-notif-body"><b>{t.batchSummary || t.items.map((it) => it.name).join(", ") || TYPE_LABEL[t.type]}</b><small>{rupiah(t.total)} · {shortId(t.id)} · {jam(t.at)}</small></span>
                  </Link>
                ))}
                {pending === 0 && <p className="wd-pop-note">Tidak ada catatan suara yang menunggu dicek. Semua beres.</p>}
                {pending > 6 && <Link className="wd-pop-more" href="/transaksi?status=pending" onClick={() => bell.setOpen(false)}>Lihat semua {pending} catatan</Link>}
              </div>
            )}
          </div>
          <Link className="wd-icon-btn" href="/pengaturan" aria-label="Pengaturan" title="Pengaturan"><Icon name="gear" size={22} /></Link>
        </div>
      </header>

      {isDemo && <p className="wd-demo" role="status"><b>Data contoh</b> — angka simulasi untuk warung ini. Mulai catat penjualan, nanti terisi data warungmu.</p>}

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
          <div className="wd-head-actions"><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /><ArrowBtn href={`/detail?${wRange}`} label="Analitik lengkap" /></div>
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
                        <span className="wd-tip"><span><i className="dot a" />{rupiah(d.total)}</span><span><i className="dot b" />QRIS {rupiah(d.qris)}</span><span>{d.count} nota</span></span>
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
        {(() => {
          const d = days[selDay];
          return (
            <div className="wd-day-foot">
              <span>{DAY_LABEL[d.i]}, {addDays(wp.from, d.i).toLocaleDateString("id-ID", { day: "numeric", month: "long" })}: <b>{rupiah(d.total)}</b> dari {d.count} nota</span>
              {d.count > 0 && <Link href={`/transaksi?date=${d.key}&type=sale`}>Lihat transaksi hari ini →</Link>}
            </div>
          );
        })()}
      </section>

      <section className="wd-card wd-biz" aria-labelledby="biz-h">
        <div className="wd-card-head"><h2 id="biz-h">Data Usaha</h2><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /></div>
        {biz.map((b) => (
          <div key={b.label} className={`wd-tile ${b.tone}`}>
            <div className="wd-tile-top"><span>{b.label}</span><ArrowBtn href={b.href} label={`Detail ${b.label}`} /></div>
            <b><Icon name={b.icon} />{b.value}</b>
          </div>
        ))}
      </section>

      <section id="aktivitas" className="wd-card wd-act" aria-labelledby="act-h">
        <div className="wd-card-head"><h2 id="act-h">Aktivitas Terbaru</h2><ArrowBtn href="/transaksi" label="Semua transaksi" /></div>
        <ul>
          {recent.map((t) => {
            const main = t.items.find((it) => it.menuId && it.menuId !== "nasi") ?? t.items[0];
            const wait = t.reviewStatus === "pending";
            return (
              <li key={t.id}><Link className="wd-row-link" href={`/transaksi?id=${t.id}`} aria-label={`Detail transaksi ${shortId(t.id)}`}>
                <Food id={main?.menuId} round />
                <div className="wd-act-body">
                  <b>{main?.name ?? "Pesanan"}{t.items.length > 1 ? ` +${t.items.length - 1} item` : ""}</b>
                  <span className="wd-meta"><span>{rupiah(t.total)}</span><span>{shortId(t.id)}</span><span><Icon name="clock" size={15} />{jam(t.at)}</span></span>
                </div>
                <span className={`wd-status ${wait ? "wait" : "done"}`}>{wait ? "Menunggu" : "Selesai"}</span>
              </Link></li>
            );
          })}
          {recent.length === 0 && <li className="muted">Belum ada transaksi.</li>}
        </ul>
      </section>

      <section id="cara-bayar" className="wd-card wd-pay" aria-labelledby="pay-h">
        <div className="wd-card-head"><h2 id="pay-h">Cara Bayar</h2><ArrowBtn href={`/transaksi?${wRange}&type=sale&pay=qris`} label="Transaksi QRIS minggu ini" /></div>
        <PaymentDonut payment={w.payment} size={170} />
      </section>

      <section id="menu-teratas" className="wd-card wd-top" aria-labelledby="top-h">
        <div className="wd-card-head"><h2 id="top-h">Menu Teratas</h2><div className="wd-head-actions"><PeriodSelect value={week} onChange={(v) => { setWeek(v); setSel(null); }} /><ArrowBtn href={`/detail?${wRange}#menu`} label="Analitik menu" /></div></div>
        <ul>
          {topMenu.map((m) => (
            <li key={m.name}><Link className="wd-row-link" href={`/transaksi?${wRange}&type=sale&q=${encodeURIComponent(m.name)}`} aria-label={`Transaksi ${m.name}`}>
              <Food id={idByName.get(m.name)} />
              <span className="wd-top-name">{m.name}</span>
              <b>{Math.round(m.qty).toLocaleString("id-ID")}</b><small>pesanan</small>
            </Link></li>
          ))}
          {topMenu.length === 0 && <li className="muted">Belum ada penjualan minggu ini.</li>}
        </ul>
      </section>
    </div>
  );
}
