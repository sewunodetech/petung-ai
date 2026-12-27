import Link from "next/link";
import { requireAdmin } from "@/lib/server/admin/guard";
import { growthDatabase } from "@/lib/server/growth/db";

export default async function Overview() {
  await requireAdmin();
  const db = await growthDatabase();
  const now = new Date().toISOString();
  const count = async (sql: string, args: string[] = []) => Number((await db.execute({ sql, args })).rows[0]?.n ?? 0);
  const [users, stores, activeAccess, exempt, redemptions, pendingRef, rewardedRef, newTickets, openTickets] = await Promise.all([
    count("SELECT count(*) n FROM users"),
    count("SELECT count(*) n FROM stores WHERE user_id <> ''"),
    count("SELECT count(*) n FROM store_access WHERE expires_at > ?", [now]),
    count("SELECT count(*) n FROM access_exempt"),
    count("SELECT count(*) n FROM voucher_redemptions"),
    count("SELECT count(*) n FROM referrals WHERE status='pending'"),
    count("SELECT count(*) n FROM referrals WHERE status='rewarded'"),
    count("SELECT count(*) n FROM support_tickets WHERE status='new'"),
    count("SELECT count(*) n FROM support_tickets WHERE status IN ('new','in_progress')"),
  ]);
  return (
    <>
      <h1>Ringkasan</h1>
      <p className="sub">Data nyata dari database customer (tanpa data demo/seed). Menu operasional dipisah dari menu data &amp; pengambilan data di sidebar.</p>
      <div className="adm-grid">
        <div className="adm-card kpi"><div className="label">Akun terdaftar</div><div className="value">{users}</div><div className="small muted">{stores} toko · {exempt} akun lama dikecualikan dari kunci</div></div>
        <div className="adm-card kpi"><div className="label">Akses aktif (berakhir &gt; sekarang)</div><div className="value">{activeAccess}</div><div className="small muted">dari voucher / referral / perpanjangan admin</div></div>
        <div className="adm-card kpi"><div className="label">Voucher dipakai</div><div className="value">{redemptions}</div><div className="small muted"><Link href="/admin/vouchers">Kelola Voucher &amp; Referral →</Link></div></div>
        <div className="adm-card kpi"><div className="label">Referral</div><div className="value">{pendingRef} <span className="small muted" style={{ fontWeight: 400 }}>menunggu</span></div><div className="small muted">{rewardedRef} hadiah masuk</div></div>
        <div className="adm-card kpi"><div className="label">Tiket support</div><div className="value">{newTickets} <span className="small muted" style={{ fontWeight: 400 }}>baru</span></div><div className="small muted">{openTickets} belum selesai · <Link href="/admin/support">Buka Support →</Link></div></div>
        <div className="adm-card kpi"><div className="label">Pengguna</div><div className="value">{users}</div><div className="small muted"><Link href="/admin/users">Cari akun &amp; atur akses →</Link></div></div>
      </div>
      <div className="adm-card">
        <h2>Menu</h2>
        <div className="adm-actions">
          <Link className="adm-badge info" href="/admin/vouchers">Voucher &amp; Referral</Link>
          <Link className="adm-badge info" href="/admin/users">Pengguna</Link>
          <Link className="adm-badge info" href="/admin/support">Support</Link>
          <span className="small muted">Menu data &amp; pengambilan data (Akuisisi, Funnel, dll.) ada di grup terpisah di sidebar.</span>
        </div>
      </div>
    </>
  );
}
