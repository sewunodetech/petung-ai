import { requireAdmin } from "@/lib/server/admin/guard";
import { errorsUptime } from "@/lib/server/admin/metrics";
import { Bars, DataNote, Kpi, dt, pct } from "../../ui";

export default async function Errors() {
  await requireAdmin();
  const e = await errorsUptime();
  const up = (u: { pct: number | null; total: number; latency: number }) => (u.total ? pct(u.pct, 2) : "belum ada data");
  return (
    <>
      <h1>Error & uptime</h1>
      <p className="sub">Ringkasan uptime dan error aplikasi.</p>
      <DataNote source="events, uptime_pings (menu lama, disembunyikan dari navigasi)" updatedAt={new Date().toISOString()} />
      <div className="adm-grid">
        <Kpi label="Uptime 24 jam" value={up(e.uptime.d1)} hint={`latensi rata-rata ${e.uptime.d1.latency} ms`} />
        <Kpi label="Uptime 7 hari" value={up(e.uptime.d7)} hint={`${e.uptime.d7.total} pengecekan`} />
        <Kpi label="Uptime 30 hari" value={up(e.uptime.d30)} hint={`${e.incidents.length} insiden`} />
      </div>
      <div className="adm-card" style={{ marginBottom: 16 }}>
        <h2>Error per hari (14 hari)</h2>
        <Bars labels={e.daily.map((d) => d.day)} series={[{ label: "Klien", values: e.daily.map((d) => d.client) }, { label: "API 5xx", values: e.daily.map((d) => d.api) }]} height={120} />
      </div>
      <div className="adm-two">
        <div className="adm-card"><h2>Error teratas (7 hari)</h2>
          <table><thead><tr><th>Jenis</th><th>Pesan</th><th className="n">Jumlah</th><th className="n">Akun</th></tr></thead>
            <tbody>{e.top.length ? e.top.map((t) => <tr key={t.name + t.detail}><td>{t.name}</td><td>{t.detail || "–"}</td><td className="n">{t.count}</td><td className="n">{t.accounts}</td></tr>) : <tr><td colSpan={4} className="muted">Tidak ada error.</td></tr>}</tbody></table>
        </div>
        <div className="adm-card"><h2>Insiden (30 hari)</h2>
          {e.incidents.length ? <table><thead><tr><th>Mulai</th><th>Pulih</th><th className="n">Menit</th></tr></thead>
            <tbody>{e.incidents.map((i) => <tr key={i.start}><td>{dt(i.start)}</td><td>{dt(i.end)}</td><td className="n">{i.minutes}</td></tr>)}</tbody></table> : <p className="muted">Tidak ada insiden.</p>}
        </div>
      </div>
    </>
  );
}
