import { requireAdmin } from "@/lib/server/admin/guard";
import { acquisition } from "@/lib/server/admin/metrics";
import { Breakdown, pct } from "../../ui";

export default async function Acquisition() {
  await requireAdmin();
  const a = await acquisition(30);
  return (
    <>
      <h1>Akuisisi</h1>
      <p className="sub">30 hari. Pendaftar per sumber (utm/ref atau domain referrer saat daftar) dan kunjungan landing tanpa cookie.</p>
      <div className="adm-card" style={{ marginBottom: 16 }}>
        <h2>Sumber pendaftar</h2>
        <table><thead><tr><th>Sumber</th><th className="n">Daftar</th><th className="n">Transaksi pertama</th><th className="n">Aktivasi</th><th className="n">Berbayar</th></tr></thead>
          <tbody>{a.bySource.map((s) => <tr key={s.source}><td>{s.source}</td><td className="n">{s.signups}</td><td className="n">{s.activated}</td><td className="n">{pct(s.signups ? s.activated / s.signups : 0)}</td><td className="n">{s.paid}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="adm-two"><Breakdown title="utm_source" rows={a.utm} /><Breakdown title="Referrer" rows={a.referrer} /></div>
      <div className="adm-two"><Breakdown title="Kampanye" rows={a.campaign} /><Breakdown title="Halaman" rows={a.path} /></div>
      <div className="adm-two"><Breakdown title="Perangkat" rows={a.device} /><div className="adm-card small muted"><h2>Cara kunjungan dihitung</h2>Tanpa cookie dan tanpa localStorage. IP tidak disimpan: pengunjung unik = hash(salt harian acak di memori + IP + user agent), sehingga tidak bisa dilacak lintas hari. Bot, Do-Not-Track, dan Global Privacy Control diabaikan. Path disimpan tanpa query, referrer hanya domainnya.</div></div>
    </>
  );
}
