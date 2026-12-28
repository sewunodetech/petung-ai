import { NextResponse, type NextRequest } from "next/server";
import { dashboardUrl, isDashboardHost, isLandingHost, resolveAppUrl } from "@/lib/hosts";

/* Dashboard-host pages, served from app/(web)/analitik/<slug>. */
const WEB_PAGES = ["detail", "ringkasan", "transaksi", "menu", "bantuan", "pengaturan"];
const PUBLIC_PATHS = new Set(["/login", "/landing", "/manifest.webmanifest", "/sw.js", "/silero-worker.js"]);
const LANDING_PUBLIC_PATHS = new Set(["/", "/landing", "/manifest.webmanifest", "/sw.js", "/silero-worker.js"]);

const PUBLIC_STATIC_PATHS = new Set(["/landing", "/manifest.webmanifest", "/sw.js", "/silero-worker.js"]);
const PRIVATE_CACHE = "private, no-cache, no-store, max-age=0, must-revalidate";
const NO_STORE = "no-store";

function isAuthActive() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

function withCache(res: NextResponse, value: string) {
  res.headers.set("Cache-Control", value);
  return res;
}

/* Host-based split:
 * - sebut.id / www.sebut.id: landing at `/` publicly (rewritten to /landing). When
 *   NEXT_PUBLIC_APP_HOST points at another host (app.sebut.id), all app paths on the landing host
 *   (/login, /kasir, /dashboard, /r/CODE, etc.) redirect 307 to the app host preserving path+query.
 *   If no separate app host is configured (default www), app paths are served on the same host.
 * - dashboard.* serves only the web analytics dashboard.
 * - app.sebut.id (when configured) and localhost serve the PWA app + Google login. The Google
 *   callback is <app-host>/api/auth/google/callback (registered for app.sebut.id and www.sebut.id).
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");

  if (isLandingHost(host)) {
    if (pathname === "/") return NextResponse.rewrite(new URL(`/landing${search}`, req.url));
    if (LANDING_PUBLIC_PATHS.has(pathname) || pathname.startsWith("/silero-assets/")) {
      return NextResponse.next();
    }
    // When the app has its own host (NEXT_PUBLIC_APP_HOST=app.sebut.id), every app path on the
    // landing host is sent to the app host with its path + query intact (login next, /r/CODE referral
    // links, voucher/referral codes, etc.). A 307 keeps rollback safe from browser-cached redirects.
    const appBase = resolveAppUrl(process.env);
    try {
      const app = new URL(appBase);
      if (!isLandingHost(app.host) && app.host.toLowerCase() !== (host ?? "").trim().toLowerCase()) {
        return withCache(NextResponse.redirect(new URL(`${pathname}${search}`, app), 307), NO_STORE);
      }
    } catch {}
    // Otherwise (app hosted on www, default) paths continue below and are served on this same host.
  }

  // Admin console has its own separate login/session (never the customer Google session).
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return withCache(NextResponse.next(), PRIVATE_CACHE);
  // Referral invite links are public and only set a short-lived capture cookie before login.
  if (pathname.startsWith("/r/")) return withCache(NextResponse.next(), NO_STORE);

  const isPublic = PUBLIC_PATHS.has(pathname) || pathname.startsWith("/silero-assets/");

  if (isAuthActive() && !isPublic && !req.cookies.get("petung_session")?.value) {
    const loginUrl = new URL("/login", req.url);
    const next = `${pathname}${search}`;
    if (next && next !== "/") loginUrl.searchParams.set("next", next);
    return withCache(NextResponse.redirect(loginUrl, 307), PRIVATE_CACHE);
  }

  if (isDashboardHost(host)) {
    if (pathname === "/login") return withCache(NextResponse.next(), PRIVATE_CACHE);
    if (pathname === "/") return withCache(NextResponse.rewrite(new URL(`/analitik${search}`, req.url)), PRIVATE_CACHE);
    const slug = pathname.slice(1);
    if (WEB_PAGES.includes(slug)) return withCache(NextResponse.rewrite(new URL(`/analitik/${slug}${search}`, req.url)), PRIVATE_CACHE);
    if (pathname === "/analitik") return withCache(NextResponse.redirect(new URL(`/${search}`, req.url), 308), NO_STORE);
    if (pathname.startsWith("/analitik/") && WEB_PAGES.includes(pathname.slice(10))) return withCache(NextResponse.redirect(new URL(`/${pathname.slice(10)}${search}`, req.url), 308), NO_STORE);
    // no PWA on this host: no manifest, no service worker
    if (pathname === "/manifest.webmanifest" || pathname === "/sw.js") return withCache(new NextResponse(null, { status: 404 }), PRIVATE_CACHE);
    // PWA pages are not served here (a redirect to the app host would be relativized by `next dev`, so 404 instead)
    return withCache(new NextResponse("Not found on the dashboard host", { status: 404 }), PRIVATE_CACHE);
  }

  if (pathname === "/analitik/detail") return withCache(NextResponse.redirect(dashboardUrl(`/detail${search}`), 307), NO_STORE);
  if (pathname === "/analitik" || pathname === "/dashboard/analitik") {
    return withCache(NextResponse.redirect(dashboardUrl(`/${search}`), 307), NO_STORE);
  }
  // PWA manifest/service worker and landing page assets stay publicly cacheable.
  if (PUBLIC_STATIC_PATHS.has(pathname) || pathname.startsWith("/silero-assets/")) return NextResponse.next();
  // App, login, admin and dashboard pages carry account-specific shells/state: never publicly cached.
  return withCache(NextResponse.next(), PRIVATE_CACHE);
}

export const config = {
  // pages + the two PWA files; skip API routes, Next internals and static files
  matcher: ["/((?!api|_next|.*\\.(?:png|svg|ico|jpg|webp|avif|woff2?|css|js|txt)$).*)", "/sw.js", "/manifest.webmanifest"],
};
