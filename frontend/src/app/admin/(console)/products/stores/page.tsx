import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { normalizeProductFilter, productStores } from "@/lib/server/admin/metrics";
import { dt, fmt, rp } from "../../../ui";

export default async function ProductStores({ searchParams }: { searchParams: Promise<{ key?: string; days?: string; city?: string }> }) {
  const sp = await searchParams;
  const key = (sp.key ?? "").slice(0, 100);
  if (!key) notFound();
  const f = normalizeProductFilter(sp);
  // per-warung data: super admin only, audit entry written before any data is read
  await requireSuperAndAudit("view.product_stores", [`product=${key}`, `days=${f.days}`, f.city && `city=${f.city}`].filter(Boolean).join(" "));
  const list = await productStores(key, f);
  const name = list[0]?.name ?? key;
  return (
    <>
      <p className="small"><Link href={`/admin/products?days=${f.days}${f.city ? `&city=${encodeURIComponent(f.city)}` : ""}`}>← Produk terlaris</Link></p>
      <h1>{name} · per warung</h1>
      <p className="sub">{f.days} hari terakhir{f.city ? ` · ${f.city}` : ""} · {list.length} warung.</p>
      <div className="adm-card">
        <table>
          <thead><tr><th>Warung</th><th>Kota</th><th>Provinsi</th><th className="n">Unit</th><th className="n">Omzet</th><th>Terakhir terjual</th></tr></thead>
          <tbody>{!list.length && <tr><td colSpan={6} className="muted">Belum ada data.</td></tr>}{list.map((s) => (
            <tr key={s.id}><td><Link href={`/admin/users/${s.id}`}>{s.storeName || s.id}</Link></td><td>{s.city}</td><td className="small muted">{s.province}</td>
              <td className="n">{fmt(Math.round(s.units))}</td><td className="n">{rp(s.revenue)}</td><td className="small">{dt(s.last)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
