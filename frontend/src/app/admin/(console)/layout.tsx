import { requireAdmin } from "@/lib/server/admin/guard";
import { pendingPaymentCount } from "@/lib/server/growth/payments";
import { Nav } from "./Nav";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const pendingPayments = user.role === "super_admin" ? await pendingPaymentCount().catch(() => 0) : 0;
  return (
    <div className="adm-shell">
      <aside className="adm-side">
        <div className="adm-brand"><span className="adm-dot" /><div>Sebut Internal<small>admin dashboard</small></div></div>
        <Nav superAdmin={user.role === "super_admin"} pendingPayments={pendingPayments} />
        <div className="who">
          <div><b style={{ color: "var(--text)" }}>{user.displayName}</b></div>
          <div>{user.username} · {user.role === "super_admin" ? "super admin" : "analyst"}</div>
          <form method="post" action="/api/admin/logout" style={{ marginTop: 8 }}><button className="ghost" type="submit">Keluar</button></form>
        </div>
      </aside>
      <main className="adm-main">{children}</main>
    </div>
  );
}
