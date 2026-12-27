import { requireAdmin } from "@/lib/server/admin/guard";
import { acquisitionReal } from "@/lib/server/admin/real-metrics";
import { DataNote, Kpi, fmt, formatDayKey, pct } from "../../ui";

export default async function Acquisition() {
  await requireAdmin();
  const a = await acquisitionReal(Date.now(), 30);
  return (
    <>
      <h1>Akuisisi</h1>
      <p className="sub">Pendaftar 30 hari terakhir (hari WIB) dan asalnya: ajakan, voucher, atau langsung.</p>
      <DataNote source="data pendaftaran, ajakan, dan voucher" updatedAt={a.updatedAt} demoStores={a.demoStores} />
      {a.total === 0 ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <>
          <div className="adm-grid">
            {a.sources.map((source) => (
              <Kpi key={source.key} label={`Pendaftar · ${source.label}`} value={fmt(source.count)} hint={`${pct(a.total ? source.count / a.total : 0)} dari ${fmt(a.total)} pendaftar`} />
            ))}
          </div>
          <div className="adm-card">
            <h2>Pendaftar per hari (WIB)</h2>
            <div className="adm-wrap">
              <table>
                <thead><tr><th>Hari</th><th className="n">Daftar</th><th className="n">Ajakan</th><th className="n">Voucher</th><th className="n">Langsung</th></tr></thead>
                <tbody>
                  {a.daily.map((day) => (
                    <tr key={day.day}><td className="nowrap">{formatDayKey(day.day)}</td><td className="n">{fmt(day.total)}</td><td className="n">{fmt(day.referral)}</td><td className="n">{fmt(day.voucher)}</td><td className="n">{fmt(day.direct)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>Satu akun dihitung satu kali sesuai asal saat mendaftar: ajakan bila ada di data referral, voucher bila pernah memakai kode, sisanya langsung.</p>
          </div>
        </>
      )}
    </>
  );
}
