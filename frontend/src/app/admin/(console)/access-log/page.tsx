import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { accessLog } from "@/lib/server/admin/metrics";
import { DataNote, dt } from "../../ui";

export default async function AccessLog() {
  await requireSuperAndAudit("view.access_log");
  const log = await accessLog(300);
  return (
    <>
      <h1>Log akses</h1>
      <p className="sub">Catatan aktivitas admin: login, tampilan data, dan setiap perubahan.</p>
      <DataNote source="access_log (300 entri terbaru)" updatedAt={new Date().toISOString()} />
      <div className="adm-card">
        <table><thead><tr><th>Waktu (WIB)</th><th>Admin</th><th>Aksi</th><th>Target</th><th>IP</th></tr></thead>
          <tbody>{log.map((l, i) => <tr key={i}><td className="small">{dt(l.at)}</td><td>{l.admin}</td><td className="mono">{l.action}</td><td className="mono">{l.target || "–"}</td><td className="mono muted">{l.ip || "–"}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}
