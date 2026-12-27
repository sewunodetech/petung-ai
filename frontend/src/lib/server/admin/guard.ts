import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ADMIN_COOKIE, audit, clientIp, isSuper, sessionUser, type AdminUser } from "./auth";

/** For admin pages: redirect to the admin login unless an admin session is present. */
export async function requireAdmin(): Promise<AdminUser> {
  const user = await sessionUser((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!user) redirect("/admin/login");
  return user;
}

/**
 * Per-user (identifiable) data: super admins only. Writes the audit entry first;
 * if that write fails the page errors and no data is rendered.
 * Other roles get a 404 so the page's existence is not confirmed.
 */
export async function requireSuperAndAudit(action: string, target = ""): Promise<AdminUser> {
  const user = await requireAdmin();
  if (!isSuper(user)) notFound();
  await audit(user, action, target, clientIp(await headers()));
  return user;
}
