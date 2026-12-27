import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { accessLog } from "@/lib/server/admin/metrics";
import { dt } from "../../ui";

export default async function AccessLog() {
  await requireSuperAndAudit("view.access_log");
  const log = await accessLog(300);
  return (
    <>
      <h1>Log akses</h1>
      <p className="sub">Append-only (trigger database menolak UPDATE/DELETE). Mencatat login admin, setiap tampilan data per pengguna, dan setiap perubahan.</p>
      <div className="adm-card">
        <table><thead><tr><th>Waktu (WIB)</th><th>Admin</th><th>Aksi</th><th>Target</th><th>IP</th></tr></thead>
          <tbody>{log.map((l, i) => <tr key={i}><td className="small">{dt(l.at)}</td><td>{l.admin}</td><td className="mono">{l.action}</td><td className="mono">{l.target || "–"}</td><td className="mono muted">{l.ip || "–"}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}
