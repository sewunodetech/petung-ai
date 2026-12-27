import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { funnelReal } from "@/lib/server/admin/real-metrics";
import { DataNote, fmt, formatMonthKey, pct } from "../../ui";

export default async function Funnel({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdmin();
  const days = [30, 90, 365].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  const f = await funnelReal(Date.now(), days);
  const top = f.steps[0].value || 1;
  const empty = f.steps[0].value === 0;
  return (
    <>
      <h1>Funnel</h1>
      <p className="sub">Alur akun yang mendaftar dalam {days} hari terakhir (hari WIB) · {[30, 90, 365].map((d) => <Link key={d} href={`/admin/funnel?days=${d}`} style={{ marginLeft: 6, fontWeight: d === days ? 800 : 400 }}>{d} hari</Link>)}</p>
      <DataNote source="data pendaftaran, profil toko, dan transaksi" updatedAt={f.updatedAt} demoStores={f.demoStores} />
      {empty ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <div className="adm-card">
          {f.steps.map((step, i) => (
            <div className="funnel-row" key={step.key}>
              <div>{step.label}</div>
              <div className="bar"><i style={{ width: `${Math.max(1, (step.value / top) * 100)}%` }} /></div>
              <div className="n" style={{ textAlign: "right", fontWeight: 700 }}>{fmt(step.value)}</div>
              <div className="small muted" style={{ textAlign: "right" }}>{i ? pct(f.steps[i - 1].value ? step.value / f.steps[i - 1].value : 0, 1) : ""}</div>
            </div>
          ))}
          <p className="small muted" style={{ marginBottom: 0 }}>
            Toko siap = profil toko tersimpan di akun itu. Transaksi pertama = minimal satu transaksi tercatat. Aktif 7 hari = ada transaksi dalam 7 hari WIB terakhir. Median daftar → transaksi pertama: <b>{f.medianDaysToFirstTx == null ? "–" : `${f.medianDaysToFirstTx.toFixed(1)} hari`}</b>.
          </p>
        </div>
      )}
      <div className="adm-card">
        <h2>Per bulan daftar (WIB)</h2>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Bulan</th><th className="n">Daftar</th><th className="n">Toko siap</th><th className="n">Transaksi pertama</th></tr></thead>
            <tbody>
              {f.byMonth.length ? f.byMonth.map((m) => (
                <tr key={m.month}><td className="nowrap">{formatMonthKey(m.month)}</td><td className="n">{fmt(m.daftar)}</td><td className="n">{fmt(m.tokoSiap)}</td><td className="n">{fmt(m.transaksiPertama)}</td></tr>
              )) : <tr><td colSpan={4} className="muted">Belum ada data.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
