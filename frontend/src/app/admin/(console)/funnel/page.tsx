import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { funnel } from "@/lib/server/admin/metrics";
import { fmt, pct } from "../../ui";

export default async function Funnel({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdmin();
  const days = [30, 90, 365].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  const f = await funnel(days);
  const top = f.steps[0].value || 1;
  return (
    <>
      <h1>Funnel</h1>
      <p className="sub">Alur dari kunjungan sampai transaksi pertama · {[30, 90, 365].map((d) => <Link key={d} href={`/admin/funnel?days=${d}`} style={{ marginLeft: 6, fontWeight: d === days ? 800 : 400 }}>{d} hari</Link>)}</p>
      <div className="adm-card" style={{ marginBottom: 16 }}>
        {f.steps.map((s, i) => (
          <div className="funnel-row" key={s.key}>
            <div>{s.label}</div>
            <div className="bar"><i style={{ width: `${Math.max(1, (s.value / top) * 100)}%` }} /></div>
            <div className="n" style={{ textAlign: "right", fontWeight: 700 }}>{fmt(s.value)}</div>
            <div className="small muted" style={{ textAlign: "right" }}>{i ? pct(f.steps[i - 1].value ? s.value / f.steps[i - 1].value : 0, 1) : ""}</div>
          </div>
        ))}
        <p className="small muted">Persentase di kanan = konversi dari langkah sebelumnya. Median waktu daftar → transaksi pertama: <b>{f.medianDaysToActivate == null ? "–" : `${f.medianDaysToActivate.toFixed(1)} hari`}</b>.</p>
      </div>
      <div className="adm-card">
        <h2>Konversi per bulan daftar</h2>
        <table><thead><tr><th>Bulan</th><th className="n">Daftar</th><th className="n">Transaksi pertama</th><th className="n">%</th><th className="n">Berbayar</th><th className="n">%</th></tr></thead>
          <tbody>{f.byMonth.length ? f.byMonth.map((m) => <tr key={m.month}><td>{m.month}</td><td className="n">{m.signups}</td><td className="n">{m.activated}</td><td className="n">{pct(m.signups ? m.activated / m.signups : 0)}</td><td className="n">{m.paid}</td><td className="n">{pct(m.signups ? m.paid / m.signups : 0)}</td></tr>) : <tr><td colSpan={6} className="muted">Belum ada data.</td></tr>}</tbody>
        </table>
      </div>
    </>
  );
}
