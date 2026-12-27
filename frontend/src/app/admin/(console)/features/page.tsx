import { requireAdmin } from "@/lib/server/admin/guard";
import { featureUsage } from "@/lib/server/admin/metrics";
import { Meter, fmt, pct } from "../../ui";

const LABEL: Record<string, string> = { kasir: "Kasir suara", catat: "Catat (owner)", struk: "Foto struk", close: "Tutup hari", dashboard: "Laporan", analitik: "Analitik web", menu: "Menu", settings: "Pengaturan", owner: "Owner" };

export default async function Features() {
  await requireAdmin();
  const u = await featureUsage(30);
  const max = Math.max(1, ...u.features.map((f) => f.uses));
  return (
    <>
      <h1>Pemakaian fitur</h1>
      <p className="sub">30 hari terakhir. Jangkauan dihitung dari {fmt(u.activeAccounts)} akun aktif.</p>
      <div className="adm-card">
        <table><thead><tr><th>Fitur</th><th className="n">Dipakai</th><th className="n">vs 30 hr sebelumnya</th><th className="n">Akun</th><th className="n">Jangkauan</th><th style={{ width: "28%" }} /></tr></thead>
          <tbody>{!u.features.length && <tr><td colSpan={6} className="muted">Belum ada data.</td></tr>}{u.features.map((f) => {
            const ch = f.prevUses ? (f.uses - f.prevUses) / f.prevUses : null;
            return <tr key={f.feature}><td>{LABEL[f.feature] ?? f.feature}</td><td className="n">{fmt(f.uses)}</td><td className={`n ${ch == null ? "flat" : ch >= 0 ? "up" : "down"}`}>{ch == null ? "–" : `${ch >= 0 ? "+" : ""}${(ch * 100).toFixed(0)}%`}</td><td className="n">{f.accounts}</td><td className="n">{pct(f.reach)}</td><td><Meter value={f.uses} max={max} /></td></tr>;
          })}</tbody>
        </table>
      </div>
    </>
  );
}
