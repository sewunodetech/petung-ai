import Link from "next/link";
import { requireAdmin, requireSuperAndAudit } from "@/lib/server/admin/guard";
import { feedbackSummaryReal } from "@/lib/server/admin/real-metrics";
import { DataNote, dt, fmt } from "../../ui";

const STATUS_LABEL: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };

export default async function Feedback() {
  const user = await requireAdmin();
  const superAdmin = user.role === "super_admin";
  if (superAdmin) await requireSuperAndAudit("view.feedback_notes");
  const f = await feedbackSummaryReal(Date.now(), superAdmin);
  return (
    <>
      <h1>Feedback &amp; catatan</h1>
      <p className="sub">Laporan yang dikirim pengguna lewat menu Bantuan.{superAdmin ? "" : " Identitas warung disembunyikan untuk analyst."}</p>
      <DataNote source="support_tickets, support_messages, stores, users (tanpa toko demo)" updatedAt={f.updatedAt} demoStores={f.demoStores} />
      {f.counts.total === 0 ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <>
          <div className="adm-grid adm-grid-4">
            <div className="adm-card kpi"><div className="label">Total laporan</div><div className="value">{fmt(f.counts.total)}</div><div className="small muted">dari menu Bantuan</div></div>
            <div className="adm-card kpi"><div className="label">Baru</div><div className="value">{fmt(f.counts.new)}</div><div className="small muted">belum direspons</div></div>
            <div className="adm-card kpi"><div className="label">Diproses</div><div className="value">{fmt(f.counts.in_progress)}</div><div className="small muted">sudah dibalas, belum selesai</div></div>
            <div className="adm-card kpi"><div className="label">Selesai</div><div className="value">{fmt(f.counts.done)}</div><div className="small muted"><Link href="/admin/support">Buka Bantuan →</Link></div></div>
          </div>
          {superAdmin ? (
            <div className="adm-card">
              <h2>Laporan terbaru</h2>
              <div className="adm-wrap">
                <table>
                  <thead><tr><th>Diperbarui</th><th>Warung</th><th>Email</th><th>Judul</th><th>Status</th><th>Pesan terakhir</th><th className="n">Pesan</th></tr></thead>
                  <tbody>
                    {f.items.map((item) => (
                      <tr key={item.id}>
                        <td className="nowrap small">{dt(item.updatedAt)}</td>
                        <td>{item.storeName}</td>
                        <td className="nowrap small muted">{item.emailMasked || "–"}</td>
                        <td><Link href="/admin/support">{item.subject || "(tanpa judul)"}</Link></td>
                        <td><span className={`adm-badge ${item.status === "done" ? "ok" : item.status === "new" ? "warn" : ""}`}>{STATUS_LABEL[item.status] ?? item.status}</span></td>
                        <td className="small muted" style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.lastMessage || "–"}</td>
                        <td className="n">{item.messageCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>Tabel menampilkan {f.items.length} laporan terbaru. Balas dan ubah status lewat menu Bantuan.</p>
            </div>
          ) : (
            <div className="adm-card">
              <p className="muted" style={{ margin: 0 }}>Rincian laporan dan identitas warung hanya terlihat oleh super admin.</p>
            </div>
          )}
        </>
      )}
    </>
  );
}
