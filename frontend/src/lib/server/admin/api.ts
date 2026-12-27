import "server-only";
import { ApiError, readJSON } from "../http";
import { ADMIN_COOKIE, audit, clientIp, isSuper, readCookie, sessionUser, type AdminUser } from "./auth";

/** Server-side guard for every /api/admin/* route. Only the separate admin session cookie is accepted. */
export async function requireAdminApi(request: Request, options: { superOnly?: boolean; auditAction?: string; auditTarget?: string } = {}): Promise<AdminUser> {
  const user = await sessionUser(readCookie(request.headers, ADMIN_COOKIE));
  if (!user) throw new ApiError(401, "Sesi admin diperlukan");
  if (options.superOnly && !isSuper(user)) throw new ApiError(403, "Hanya super admin yang boleh mengakses fitur ini");
  if (options.auditAction) await audit(user, options.auditAction, options.auditTarget ?? "", clientIp(request.headers));
  return user;
}

export async function auditAdmin(request: Request, user: AdminUser, action: string, target = "") {
  await audit(user, action, target, clientIp(request.headers));
}

export async function adminJson(request: Request): Promise<Record<string, unknown>> {
  return readJSON(request);
}

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (error.retryAfter) headers["Retry-After"] = error.retryAfter;
    return Response.json({ error: error.message }, { status: error.status, headers });
  }
  console.error("admin API failed", error instanceof Error ? error.name : "unknown");
  return Response.json({ error: "Permintaan gagal diproses" }, { status: 500, headers: { "Cache-Control": "no-store" } });
}
