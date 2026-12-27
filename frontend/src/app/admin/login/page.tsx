import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, sessionUser } from "@/lib/server/admin/auth";

export default async function AdminLogin({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await sessionUser((await cookies()).get(ADMIN_COOKIE)?.value).catch(() => null)) redirect("/admin");
  const { error } = await searchParams;
  return (
    <div className="adm-login">
      <form className="box" method="post" action="/api/admin/login">
        <div className="adm-brand"><span className="adm-dot" /><div>Sebut Internal<small>khusus tim · bukan akun warung</small></div></div>
        <label htmlFor="u">Username admin</label>
        <input id="u" name="username" autoComplete="username" required maxLength={40} autoFocus />
        <label htmlFor="p">Password</label>
        <input id="p" name="password" type="password" autoComplete="current-password" required maxLength={200} />
        {error && <div className="err" role="alert">Login gagal. Periksa username dan password.</div>}
        <button type="submit">Masuk</button>
        <p className="small muted" style={{ marginTop: 14 }}>Akses dicatat di log audit.</p>
      </form>
    </div>
  );
}
