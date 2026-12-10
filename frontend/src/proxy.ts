import { NextResponse, type NextRequest } from "next/server";
import { dashboardUrl, isDashboardHost } from "@/lib/hosts";

/* Dashboard-host pages, served from app/(web)/analitik/<slug>. */
const WEB_PAGES = ["detail", "ringkasan", "transaksi", "menu", "bantuan", "pengaturan"];

/* Host-based split: the dashboard host serves only the web analytics; the PWA host never serves it. */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");

  if (isDashboardHost(host)) {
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
