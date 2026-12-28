import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { overviewReal } from "@/lib/server/admin/real-metrics";
import { getPaymentSummaryReal } from "@/lib/server/growth/payments";
import { DataNote, dt, fmt, rp } from "../ui";

const STATUS_LABEL: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };
const STATUS_CLASS: Record<string, string> = { new: "warn", in_progress: "info", done: "ok" };

export default async function Overview() {
  await requireAdmin();
  const [o, pay] = await Promise.all([overviewReal(Date.now()), getPaymentSummaryReal()]);
  const empty = o.users === 0 && o.stores === 0;
  return (
    <>
      <h1>Ringkasan</h1>
      <p className="sub">Ringkasan akun, akses, voucher, pemasukan pembayaran, dan laporan bantuan. Toko demo tidak dihitung.</p>
      <DataNote source="data akun, akses, voucher, pembayaran, dan laporan bantuan" updatedAt={o.updatedAt} demoStores={o.demoStores} />
      {empty ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <>
          <div className="adm-grid adm-grid-3">
            <div className="adm-card kpi">
              <div className="label">Akun terdaftar</div>
              <div className="value">{fmt(o.users)}</div>
              <div className="small muted">{fmt(o.stores)} toko · {fmt(o.activeAccess)} akses aktif · {fmt(o.exempt)} akun lama tetap terbuka</div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Pendaftar baru</div>
              <div className="value">{fmt(o.newUsers30d)}</div>
              <div className="small muted">30 hari terakhir</div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Toko aktif 7 hari</div>
              <div className="value">{fmt(o.activeStores7d)}</div>
              <div className="small muted">punya transaksi dalam 7 hari terakhir</div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Voucher dipakai</div>
              <div className="value">{fmt(o.redemptions)}</div>
              <div className="small muted"><Link href="/admin/vouchers">Kelola Voucher &amp; Referral →</Link></div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Pemasukan QRIS</div>
              <div className="value">{rp(pay.approvedAmount)}</div>
              <div className="small muted">{fmt(pay.approvedCount)} pembayaran aktif · {fmt(pay.pendingCount)} menunggu dicek · <Link href="/admin/payments">Kelola Pembayaran →</Link></div>
              <div className="small muted">Hanya pembayaran nyata; toko demo tidak dihitung.</div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Referral</div>
              <div className="value">{fmt(o.pendingRef)} <span className="small muted" style={{ fontWeight: 400 }}>menunggu</span></div>
              <div className="small muted">{fmt(o.rewardedRef)} hadiah sudah masuk</div>
            </div>
            <div className="adm-card kpi">
              <div className="label">Laporan bantuan</div>
              <div className="value">{fmt(o.newTickets)} <span className="small muted" style={{ fontWeight: 400 }}>baru</span></div>
              <div className="small muted">{fmt(o.openTickets)} belum selesai · <Link href="/admin/support">Buka Bantuan →</Link></div>
            </div>
          </div>
          <div className="adm-card">
            <h2>Laporan bantuan terbaru</h2>
            {o.recentTickets.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>Belum ada data.</p>
            ) : (
              <div className="adm-wrap">
                <table>
                  <thead><tr><th>Diperbarui</th><th>Judul</th><th>Status</th><th className="hide-sm">Pesan terakhir</th></tr></thead>
                  <tbody>
                    {o.recentTickets.map((t) => (
                      <tr key={t.id}>
                        <td className="nowrap small">{dt(t.updatedAt)}</td>
                        <td><Link href="/admin/support">{t.subject || "(tanpa judul)"}</Link></td>
                        <td><span className={`adm-badge ${STATUS_CLASS[t.status] ?? ""}`}>{STATUS_LABEL[t.status] ?? t.status}</span></td>
                        <td className="small muted hide-sm" style={{ maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.lastSender === "admin" ? "Admin: " : ""}{t.lastMessage || "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="small muted" style={{ marginBottom: 0 }}>Balas dan ubah status lewat menu <Link href="/admin/support">Bantuan</Link>.</p>
          </div>
        </>
      )}
    </>
  );
}
