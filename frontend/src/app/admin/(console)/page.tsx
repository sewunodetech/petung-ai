import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { overviewReal } from "@/lib/server/admin/real-metrics";
import { DataNote } from "../ui";

export default async function Overview() {
  await requireAdmin();
  const o = await overviewReal(Date.now());
  const empty = o.users === 0 && o.stores === 0;
  return (
    <>
      <h1>Ringkasan</h1>
      <p className="sub">Ringkasan akun, akses, voucher, dan laporan bantuan. Toko demo tidak dihitung.</p>
      <DataNote source="users, stores, store_access, access_exempt, voucher_redemptions, referrals, support_tickets (tanpa toko demo)" updatedAt={o.updatedAt} demoStores={o.demoStores} />
      {empty ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <div className="adm-grid adm-grid-4">
          <div className="adm-card kpi">
            <div className="label">Akun terdaftar</div>
            <div className="value">{o.users}</div>
            <div className="small muted">{o.stores} toko · {o.activeAccess} akses aktif · {o.exempt} akun lama tetap terbuka</div>
          </div>
          <div className="adm-card kpi">
            <div className="label">Voucher dipakai</div>
            <div className="value">{o.redemptions}</div>
            <div className="small muted"><Link href="/admin/vouchers">Kelola Voucher &amp; Referral →</Link></div>
          </div>
          <div className="adm-card kpi">
            <div className="label">Referral</div>
            <div className="value">{o.pendingRef} <span className="small muted" style={{ fontWeight: 400 }}>menunggu</span></div>
            <div className="small muted">{o.rewardedRef} hadiah sudah masuk</div>
          </div>
          <div className="adm-card kpi">
            <div className="label">Laporan bantuan</div>
            <div className="value">{o.newTickets} <span className="small muted" style={{ fontWeight: 400 }}>baru</span></div>
            <div className="small muted">{o.openTickets} belum selesai · <Link href="/admin/support">Buka Bantuan →</Link></div>
          </div>
        </div>
      )}
    </>
  );
}
