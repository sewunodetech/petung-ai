import { ADMIN_COOKIE, logout, readCookie, sessionCookie } from "@/lib/server/admin/auth";
import { assertSameOrigin, seeOther } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  assertSameOrigin(request);
  await logout(readCookie(request.headers, ADMIN_COOKIE)).catch(() => {});
  return seeOther(request, "/admin/login", { "Set-Cookie": sessionCookie("", 0) });
}
