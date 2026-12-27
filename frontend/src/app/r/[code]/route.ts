import { REFERRAL_COOKIE } from "@/lib/server/growth/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public invite link: store the referral code in a short-lived cookie, then send to the app. */
export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const normalized = String(code ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 64);
  const headers = new Headers({ Location: "/", "Cache-Control": "no-store" });
  if (/^[A-Z0-9_-]{2,64}$/.test(normalized)) {
    const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
    headers.set("Set-Cookie", `${REFERRAL_COOKIE}=${encodeURIComponent(normalized)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}`);
  }
  return new Response(null, { status: 302, headers });
}
