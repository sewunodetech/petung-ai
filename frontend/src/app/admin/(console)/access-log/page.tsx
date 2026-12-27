import Link from "next/link";
import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { accessLogEntries, adminActionLabel } from "@/lib/server/admin/real-metrics";
import { DataNote, formatDateTime } from "../../ui";

export default async function AccessLog({ searchParams }: { searchParams: Promise<{ kunjungan?: string }> }) {
  await requireSuperAndAudit("view.access_log");
  const includeViews = (await searchParams).kunjungan === "1";
  const log = await accessLogEntries(includeViews, 300);
  return (
    <>
      <h1>Log akses</h1>
      <p className="sub">Catatan aktivitas admin: login, tampilan data, dan setiap perubahan.</p>
      <DataNote source="log aktivitas admin" updatedAt={new Date().toISOString()} />
      <div className="adm-card">
        <div className="adm-log-toolbar">
          <span className="small muted">{includeViews ? "Kunjungan halaman ditampilkan." : "Kunjungan halaman disembunyikan agar login dan perubahan data mudah terlihat."}</span>
          <Link className="small nowrap" href={includeViews ? "/admin/access-log" : "/admin/access-log?kunjungan=1"}>
            {includeViews ? "Sembunyikan kunjungan halaman" : "Tampilkan kunjungan halaman"}
          </Link>
        </div>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Waktu (WIB)</th><th>Admin</th><th>Aksi</th><th>Target</th><th>IP</th></tr></thead>
            <tbody>
              {log.map((l, i) => (
                <tr key={i}>
                  <td className="small nowrap">{formatDateTime(l.at)}</td>
                  <td>{l.admin}</td>
                  <td>{adminActionLabel(l.action, l.target)}</td>
                  <td className="mono muted">{l.target || "–"}</td>
                  <td className="mono muted">{l.ip || "–"}</td>
                </tr>
              ))}
              {!log.length && <tr><td colSpan={5} className="muted">Belum ada data.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
