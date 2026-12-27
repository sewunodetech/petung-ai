import { ADMIN_COOKIE, audit, clientIp, isSuper, readCookie, sessionUser } from "@/lib/server/admin/auth";
import { addFeedback } from "@/lib/server/admin/metrics";
import { assertSameOrigin, seeOther } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await sessionUser(readCookie(request.headers, ADMIN_COOKIE)).catch(() => null);
  if (!user) return new Response("Not found", { status: 404 });
  try {
    assertSameOrigin(request);
    const form = await request.formData();
    const accountId = String(form.get("accountId") || "").slice(0, 64);
    // attaching a note to a specific warung is per-user data: super admins only
    if (accountId && !isSuper(user)) return new Response("Not found", { status: 404 });
    const kind = String(form.get("kind") || "note");
    const rawScore = String(form.get("score") || "");
    const back = String(form.get("back") || "/admin/feedback");
    await audit(user, `feedback.add.${kind}`, accountId, clientIp(request.headers));
    await addFeedback({ accountId, author: user.username, kind, score: rawScore === "" ? null : Number(rawScore), body: String(form.get("body") || "") });
    return seeOther(request, back.startsWith("/admin") ? back : "/admin/feedback");
  } catch {
    return seeOther(request, "/admin/feedback?error=1");
  }
}
