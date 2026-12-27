import { NextResponse, type NextRequest } from "next/server";
import { dashboardUrl, isDashboardHost, isLandingHost } from "@/lib/hosts";

/* Dashboard-host pages, served from app/(web)/analitik/<slug>. */
const WEB_PAGES = ["detail", "ringkasan", "transaksi", "menu", "bantuan", "pengaturan"];
const PUBLIC_PATHS = new Set(["/login", "/landing", "/manifest.webmanifest", "/sw.js", "/silero-worker.js"]);
const LANDING_PUBLIC_PATHS = new Set(["/", "/landing", "/manifest.webmanifest", "/sw.js", "/silero-worker.js"]);

function isAuthActive() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

/* Host-based split:
 * - sebut.id / www.sebut.id: landing at `/` publicly (rewritten to /landing), while app paths
 *   (/login, /kasir, /dashboard, etc.) are served directly on the same host — no app subdomain
 *   and no cross-host redirect loop. The Google callback is https://www.sebut.id/api/auth/google/callback.
 * - dashboard.* serves only the web analytics dashboard.
 * - app.sebut.id (optional future override) and localhost serve the same PWA app.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");

  if (isLandingHost(host)) {
    if (pathname === "/") return NextResponse.rewrite(new URL(`/landing${search}`, req.url));
    if (LANDING_PUBLIC_PATHS.has(pathname) || pathname.startsWith("/silero-assets/")) {
      return NextResponse.next();
    }
    // Other paths continue below and are served on this same host (app + login).
  }

  // Admin console has its own separate login/session (never the customer Google session).
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return NextResponse.next();
  // Referral invite links are public and only set a short-lived capture cookie before login.
  if (pathname.startsWith("/r/")) return NextResponse.next();

  const isPublic = PUBLIC_PATHS.has(pathname) || pathname.startsWith("/silero-assets/");

  if (isAuthActive() && !isPublic && !req.cookies.get("petung_session")?.value) {
    const loginUrl = new URL("/login", req.url);
    const next = `${pathname}${search}`;
    if (next && next !== "/") loginUrl.searchParams.set("next", next);
    return NextResponse.redirect(loginUrl, 307);
  }

  if (isDashboardHost(host)) {
    if (pathname === "/login") return NextResponse.next();
    if (pathname === "/") return NextResponse.rewrite(new URL(`/analitik${search}`, req.url));
    const slug = pathname.slice(1);
    if (WEB_PAGES.includes(slug)) return NextResponse.rewrite(new URL(`/analitik/${slug}${search}`, req.url));
    if (pathname === "/analitik") return NextResponse.redirect(new URL(`/${search}`, req.url), 308);
    if (pathname.startsWith("/analitik/") && WEB_PAGES.includes(pathname.slice(10))) return NextResponse.redirect(new URL(`/${pathname.slice(10)}${search}`, req.url), 308);
    // no PWA on this host: no manifest, no service worker
    if (pathname === "/manifest.webmanifest" || pathname === "/sw.js") return new NextResponse(null, { status: 404 });
    // PWA pages are not served here (a redirect to the app host would be relativized by `next dev`, so 404 instead)
    return new NextResponse("Not found on the dashboard host", { status: 404 });
  }

  if (pathname === "/analitik/detail") return NextResponse.redirect(dashboardUrl(`/detail${search}`), 307);
  if (pathname === "/analitik" || pathname === "/dashboard/analitik") {
    return NextResponse.redirect(dashboardUrl(`/${search}`), 307);
  }
  return NextResponse.next();
}

export const config = {
  // pages + the two PWA files; skip API routes, Next internals and static files
  matcher: ["/((?!api|_next|.*\\.(?:png|svg|ico|jpg|webp|avif|woff2?|css|js|txt)$).*)", "/sw.js", "/manifest.webmanifest"],
};
