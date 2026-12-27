import { requireAdmin } from "@/lib/server/admin/guard";
import { Nav } from "./Nav";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  return (
    <div className="adm-shell">
      <aside className="adm-side">
        <div className="adm-brand"><span className="adm-dot" /><div>Sebut Internal<small>admin dashboard</small></div></div>
        <Nav superAdmin={user.role === "super_admin"} />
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
