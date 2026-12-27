import Link from "next/link";
import { isSuper } from "@/lib/server/admin/auth";
import { PRODUCT_CATEGORIES } from "@/lib/server/admin/db";
import { requireAdmin } from "@/lib/server/admin/guard";
import { PERIODS, cityOptions, normalizeProductFilter, topProducts } from "@/lib/server/admin/metrics";
import { CitySelect, Kpi, Meter, Spark, Trend, fmt, rp } from "../../ui";

export default async function Products({ searchParams }: { searchParams: Promise<{ days?: string; category?: string; city?: string }> }) {
  const user = await requireAdmin();
  const cities = await cityOptions();
  const f = normalizeProductFilter(await searchParams);
  const city = cities.some((c) => c.city === f.city) ? f.city : "";
  const r = await topProducts({ ...f, city });
  const max = Math.max(1, ...r.products.map((p) => p.units));
  const qs = (key: string) => new URLSearchParams({ key, days: String(r.days), ...(city ? { city } : {}) }).toString();
  return (
    <>
      <h1>Produk terlaris</h1>
      <p className="sub">
        Gabungan semua warung dari transaksi penjualan tercatat. Anonim: produk tampil hanya bila dijual ≥{r.minProductStores} warung,
        filter kota hanya untuk kota dengan ≥{r.minGroup} warung. Rincian per warung khusus super admin dan dicatat di log akses.
      </p>
      <form className="inline adm-card" style={{ marginBottom: 14 }}>
        <select name="days" defaultValue={String(r.days)} aria-label="Periode">{PERIODS.map((d) => <option key={d} value={d}>{d} hari terakhir</option>)}</select>
        <select name="category" defaultValue={r.category} aria-label="Kategori"><option value="">Semua kategori</option>{PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <CitySelect cities={cities} value={city} />
        <button type="submit">Filter</button>
        {(city || r.category || r.days !== 30) && <a href="/admin/products" className="small">reset</a>}
      </form>
      {r.locked ? (
        <div className="lock">🔒 Kota <b>{city}</b> baru punya {r.groupStores} warung. Produk per kota hanya ditampilkan untuk kelompok minimal {r.minGroup} warung agar penjualan satu warung tidak bisa ditebak.</div>
      ) : (
        <>
          <div className="adm-grid">
            <Kpi label="Unit terjual" value={fmt(Math.round(r.totals.units))} hint={`${r.days} hari${r.category ? ` · ${r.category}` : ""}${city ? ` · ${city}` : ""}`} />
            <Kpi label="Omzet produk" value={rp(r.totals.revenue)} />
            <Kpi label="Warung yang mencatat penjualan" value={fmt(r.totals.stores)} hint={`dari ${fmt(r.groupStores)} warung${city ? ` di ${city}` : ""}`} />
          </div>
          <div className="adm-card">
            <h2>Top 20 menurut unit terjual</h2>
            {r.products.length ? (
              <table>
                <thead><tr><th className="n">#</th><th>Produk</th><th>Kategori</th><th className="n">Unit</th><th style={{ width: "16%" }} /><th className="n">Omzet</th><th className="n">Warung</th><th className="n">vs {r.days} hari sblm</th><th>Tren</th>{isSuper(user) && <th />}</tr></thead>
                <tbody>{r.products.map((p) => (
                  <tr key={p.key}>
                    <td className="n muted">{p.rank}</td><td><b>{p.name}</b></td><td className="small muted">{p.category}</td>
                    <td className="n">{fmt(Math.round(p.units))}</td><td><Meter value={p.units} max={max} /></td>
                    <td className="n">{rp(p.revenue)}</td><td className="n">{p.stores}</td>
                    <td className="n" title={`sebelumnya ${fmt(Math.round(p.prevUnits))} unit`}><Trend value={p.trend} /></td>
                    <td><Spark values={p.spark} /></td>
                    {isSuper(user) && <td><Link className="small" href={`/admin/products/stores?${qs(p.key)}`}>per warung →</Link></td>}
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="muted">Belum ada penjualan yang memenuhi batas anonim pada filter ini.</p>}
          </div>
          {!isSuper(user) && <p className="small muted" style={{ marginTop: 12 }}>Rincian per warung 🔒 hanya untuk super admin.</p>}
        </>
      )}
    </>
  );
}
