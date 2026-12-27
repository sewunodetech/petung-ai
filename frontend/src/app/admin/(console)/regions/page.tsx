import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { regions } from "@/lib/server/admin/metrics";
import { DataNote, Meter, fmt, pct, rp } from "../../ui";

type City = Awaited<ReturnType<typeof regions>>["cities"][number];
type Box = { minLng: number; maxLng: number; minLat: number; maxLat: number };
// Indonesia and a Java–Bali zoom (equirectangular, no base tiles: nothing leaves the server)
const INDONESIA: Box = { minLng: 94.5, maxLng: 141.5, minLat: -11.2, maxLat: 6.3 };
const JAVA: Box = { minLng: 105.6, maxLng: 115.9, minLat: -8.9, maxLat: -5.7 };
const colour = (c: City) => { const a = c.stores ? c.active7 / c.stores : 0; return a >= 0.6 ? "#3fb950" : a >= 0.3 ? "#d29922" : "#f85149"; };

function BubbleMap({ cities, box, label, width = 1000, scale = 1 }: { cities: City[]; box: Box; label: string; width?: number; scale?: number }) {
  const H = Math.round((width * (box.maxLat - box.minLat)) / (box.maxLng - box.minLng));
  const x = (lng: number) => ((lng - box.minLng) / (box.maxLng - box.minLng)) * width;
  const y = (lat: number) => ((box.maxLat - lat) / (box.maxLat - box.minLat)) * H;
  const max = Math.max(1, ...cities.map((c) => c.stores));
  const inside = cities.filter((c) => c.lat != null && c.lng != null && c.lng >= box.minLng && c.lng <= box.maxLng && c.lat >= box.minLat && c.lat <= box.maxLat)
    .sort((a, b) => b.stores - a.stores);
  // label the biggest cities first; skip labels that would collide with one already drawn
  const placed: { x: number; y: number; w: number }[] = [];
  return (
    <svg viewBox={`0 0 ${width} ${H}`} width="100%" role="img" aria-label={label} style={{ background: "#0a0e13", borderRadius: 6 }}>
      {box.minLat < 0 && box.maxLat > 0 && <><line x1="0" x2={width} y1={y(0)} y2={y(0)} stroke="#2a3441" strokeDasharray="4 4" /><text x="6" y={y(0) - 4} fontSize="11" fill="#4b5563">khatulistiwa</text></>}
      {[...inside].reverse().map((c) => {
        const r = (5 + Math.sqrt(c.stores / max) * 20) * scale;
        return <circle key={c.city} cx={x(c.lng!)} cy={y(c.lat!)} r={r} fill={colour(c)} fillOpacity="0.3" stroke={colour(c)}><title>{`${c.city}, ${c.province}: ${c.stores} warung, ${c.active7} aktif 7 hari`}</title></circle>;
      })}
      {inside.map((c) => {
        const r = (5 + Math.sqrt(c.stores / max) * 20) * scale;
        const text = `${c.city} ${c.stores}`;
        const lx = x(c.lng!) + r + 3, ly = y(c.lat!) + 4, w = text.length * 7;
        if (placed.some((p) => Math.abs(p.y - ly) < 14 && lx < p.x + p.w && p.x < lx + w)) return null;
        placed.push({ x: lx, y: ly, w });
        return <text key={c.city} x={lx} y={ly} fontSize="12" fill="#c9d1d9">{text}</text>;
      })}
    </svg>
  );
}

export default async function Regions() {
  await requireAdmin();
  const r = await regions();
  const maxStores = Math.max(1, ...r.cities.map((c) => c.stores));
  const total = r.cities.reduce((s, c) => s + c.stores, 0);
  return (
    <>
      <h1>Wilayah</h1>
      <p className="sub">Jumlah warung dan aktivitas per kota. Peta memakai titik tengah kota, bukan pin warung. {fmt(total)} warung di {r.cities.length} kota.</p>
      <DataNote source="accounts, events, product_sales (menu lama, disembunyikan dari navigasi)" updatedAt={new Date().toISOString()} />
      <div className="adm-card" style={{ marginBottom: 16 }}>
        <h2>Sebaran warung</h2>
        <div className="adm-two" style={{ marginBottom: 0 }}>
          <div><div className="small muted" style={{ marginBottom: 4 }}>Indonesia</div><BubbleMap cities={r.cities} box={INDONESIA} label="Peta sebaran warung per kota, Indonesia" /></div>
          <div><div className="small muted" style={{ marginBottom: 4 }}>Jawa & Bali (diperbesar)</div><BubbleMap cities={r.cities} box={JAVA} label="Peta sebaran warung per kota, Jawa dan Bali" scale={1.4} /></div>
        </div>
        <div className="legend"><span><i style={{ background: "#3fb950" }} />≥60% aktif 7 hari</span><span><i style={{ background: "#d29922" }} />30–59%</span><span><i style={{ background: "#f85149" }} />&lt;30%</span><span>ukuran = jumlah warung</span></div>
      </div>
      <div className="adm-two">
        <div className="adm-card" style={{ gridColumn: "1 / -1" }}>
          <h2>Per kota</h2>
          <table>
            <thead><tr><th>Kota</th><th>Provinsi</th><th className="n">Warung</th><th style={{ width: "14%" }} /><th className="n">Aktif 7h</th><th className="n">Teraktivasi</th><th className="n">Pro</th><th className="n">Event 30h</th><th className="n">Omzet tercatat 30h</th><th className="n">Ber-pin</th><th>Produk</th><th /></tr></thead>
            <tbody>{!r.cities.length && <tr><td colSpan={12} className="muted">Belum ada data wilayah.</td></tr>}{r.cities.map((c) => (
              <tr key={c.city}>
                <td><b>{c.city}</b></td><td className="small muted">{c.province}</td><td className="n">{c.stores}</td><td><Meter value={c.stores} max={maxStores} /></td>
                <td className="n">{c.active7} <span className="small muted">({pct(c.stores ? c.active7 / c.stores : 0)})</span></td>
                <td className="n">{c.activated}</td><td className="n">{c.pro}</td><td className="n">{fmt(c.events30)}</td><td className="n">{rp(c.sales30)}</td><td className="n">{c.pinned}</td>
                <td>{c.productsAvailable ? <Link className="small" href={`/admin/products?city=${encodeURIComponent(c.rawCity)}`}>top produk →</Link> : <span className="small muted" title={`Butuh minimal ${r.minGroup} warung`}>🔒 &lt;{r.minGroup} warung</span>}</td>
                <td>{c.rawCity && <Link className="small" href={`/admin?city=${encodeURIComponent(c.rawCity)}`}>ringkasan</Link>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      <div className="adm-card">
        <h2>Per provinsi</h2>
        <table>
          <thead><tr><th>Provinsi</th><th className="n">Kota</th><th className="n">Warung</th><th className="n">Aktif 7h</th></tr></thead>
          <tbody>{r.provinces.length ? r.provinces.map((p) => <tr key={p.province}><td>{p.province}</td><td className="n">{p.cities}</td><td className="n">{p.stores}</td><td className="n">{p.active7}</td></tr>) : <tr><td colSpan={4} className="muted">Belum ada data.</td></tr>}</tbody>
        </table>
      </div>
    </>
  );
}
