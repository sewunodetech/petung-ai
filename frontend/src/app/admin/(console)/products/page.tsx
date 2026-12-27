import { requireAdmin } from "@/lib/server/admin/guard";
import { PRODUCT_CATEGORIES, PRODUCT_PERIODS, normalizeProductFilterReal, topProductsReal, MIN_PRODUCT_STORES } from "@/lib/server/admin/real-metrics";
import { DataNote, Kpi, Meter, Spark, Trend, fmt, rp } from "../../ui";

export default async function Products({ searchParams }: { searchParams: Promise<{ days?: string; category?: string }> }) {
  await requireAdmin();
  const f = normalizeProductFilterReal(await searchParams);
  const r = await topProductsReal(f, Date.now());
  const max = Math.max(1, ...r.products.map((p) => p.units));
  return (
    <>
      <h1>Produk terlaris</h1>
      <p className="sub">Angka gabungan penjualan semua warung. Produk hanya tampil jika terjual di minimal {MIN_PRODUCT_STORES} toko; tidak ada rincian per warung.</p>
      <DataNote source="transactions.items (penjualan non-demo; waktu transaksi WIB)" updatedAt={r.updatedAt} demoStores={r.demoStores} />
      <form className="inline adm-card">
        <select name="days" defaultValue={String(r.days)} aria-label="Periode">{PRODUCT_PERIODS.map((d) => <option key={d} value={d}>{d} hari terakhir</option>)}</select>
        <select name="category" defaultValue={r.category} aria-label="Kategori"><option value="">Semua kategori</option>{PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <button type="submit">Filter</button>
        {(r.category || r.days !== 30) && <a href="/admin/products" className="small">reset</a>}
      </form>
      {r.products.length === 0 ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <>
          <div className="adm-grid">
            <Kpi label="Unit terjual" value={fmt(Math.round(r.totals.units))} hint={`${r.days} hari${r.category ? ` · ${r.category}` : ""} · produk yang memenuhi ambang`} />
            <Kpi label="Omzet produk" value={rp(r.totals.revenue)} hint="hanya produk yang memenuhi ambang" />
            <Kpi label="Toko yang menjual produk terpilih" value={fmt(r.totals.stores)} hint={`ambang minimal ${MIN_PRODUCT_STORES} toko per produk`} />
          </div>
          <div className="adm-card">
            <h2>Top 20 menurut unit terjual</h2>
            <div className="adm-wrap">
              <table>
                <thead><tr><th className="n">#</th><th>Produk</th><th>Kategori</th><th className="n">Unit</th><th style={{ width: "16%" }} /><th className="n">Omzet</th><th className="n">Toko</th><th className="n">vs {r.days} hari sblm</th><th>Tren</th></tr></thead>
                <tbody>
                  {r.products.map((p) => (
                    <tr key={p.key}>
                      <td className="n muted">{p.rank}</td><td><b>{p.name}</b></td><td className="small muted">{p.category}</td>
                      <td className="n">{fmt(Math.round(p.units))}</td><td><Meter value={p.units} max={max} /></td>
                      <td className="n">{rp(p.revenue)}</td><td className="n">{p.stores}</td>
                      <td className="n"><Trend value={p.trend} /></td>
                      <td><Spark values={p.spark} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
