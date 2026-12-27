import { clientIp, login, sessionCookie } from "@/lib/server/admin/auth";
import { assertSameOrigin, seeOther } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const form = await request.formData();
    const username = String(form.get("username") || "").trim().toLowerCase().slice(0, 40);
    const password = String(form.get("password") || "").slice(0, 200);
    const result = username && password ? await login(username, password, clientIp(request.headers)) : null;
    if (!result) return seeOther(request, "/admin/login?error=1");
    return seeOther(request, "/admin", { "Set-Cookie": sessionCookie(result.token) });
  } catch {
    return seeOther(request, "/admin/login?error=1");
  }
}
