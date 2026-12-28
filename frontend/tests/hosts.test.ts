import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { APP_URL, LANDING_URL, appUrl, isDashboardHost, isLandingHost, landingUrl, resolveAppUrl, safeRedirectTarget } from "../src/lib/hosts";
import { proxy } from "../src/proxy";

test("hosts defaults route app and landing to https://www.sebut.id (no app subdomain needed)", () => {
  assert.equal(APP_URL, "https://www.sebut.id");
  assert.equal(appUrl("/"), "https://www.sebut.id/");
  assert.equal(appUrl("/dashboard"), "https://www.sebut.id/dashboard");
  assert.equal(appUrl("kasir"), "https://www.sebut.id/kasir");

  assert.equal(LANDING_URL, "https://www.sebut.id");
  assert.equal(landingUrl("/"), "https://www.sebut.id/");
});

test("resolveAppUrl ignores legacy redirect aliases and still allows app.sebut.id later", () => {
  assert.equal(resolveAppUrl({}), "https://www.sebut.id");
  assert.equal(resolveAppUrl({ NEXT_PUBLIC_APP_HOST: "petung-ai.vercel.app" }), "https://www.sebut.id");
  assert.equal(resolveAppUrl({ NEXT_PUBLIC_APP_URL: "https://petung-ai.vercel.app" }), "https://www.sebut.id");
  assert.equal(resolveAppUrl({ NEXT_PUBLIC_APP_HOST: "petung-ai.vercel.app", NEXT_PUBLIC_APP_URL: "https://www.sebut.id" }), "https://www.sebut.id");
  assert.equal(resolveAppUrl({ NEXT_PUBLIC_APP_HOST: "app.sebut.id" }), "https://app.sebut.id");
  assert.equal(resolveAppUrl({ NEXT_PUBLIC_APP_URL: "https://contoh.id" }), "https://contoh.id");
});

test("isLandingHost matches sebut.id and www.sebut.id only", () => {
  assert.equal(isLandingHost("sebut.id"), true);
  assert.equal(isLandingHost("www.sebut.id"), true);
  assert.equal(isLandingHost("SEBUT.ID:443"), true);
  assert.equal(isLandingHost("app.sebut.id"), false);
  assert.equal(isLandingHost("dashboard.sebut.id"), false);
  assert.equal(isLandingHost("localhost:3000"), false);
  assert.equal(isLandingHost(null), false);
});

test("safeRedirectTarget blocks self, landing-host and legacy petung-ai redirect loops", () => {
  assert.equal(safeRedirectTarget("https://app.sebut.id/login", "www.sebut.id"), "https://app.sebut.id/login");
  assert.equal(safeRedirectTarget("https://www.sebut.id/login", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("https://www.sebut.id/login", "www.sebut.id:443"), null);
  assert.equal(safeRedirectTarget("https://sebut.id/kasir", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("https://petung-ai.vercel.app/login", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("https://petung-ai-dashboard.vercel.app/", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("not a url", "www.sebut.id"), null);
});

test("isDashboardHost does not match landing or main app hosts", () => {
  assert.equal(isDashboardHost("sebut.id"), false);
  assert.equal(isDashboardHost("app.sebut.id"), false);
  assert.equal(isDashboardHost("www.sebut.id"), false);
});

test("proxy serves landing at / and the app + login directly on www.sebut.id without redirecting to petung-ai", () => {
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  try {
    for (const host of ["sebut.id", "www.sebut.id"]) {
      const rootRes = proxy(new NextRequest(`https://${host}/`, { headers: { host } }));
      assert.equal(rootRes.headers.get("x-middleware-rewrite"), `https://${host}/landing`);

      const manifestRes = proxy(new NextRequest(`https://${host}/manifest.webmanifest`, { headers: { host } }));
      assert.equal(manifestRes.status, 200);
      assert.equal(manifestRes.headers.get("location"), null);

      const swRes = proxy(new NextRequest(`https://${host}/sw.js`, { headers: { host } }));
      assert.equal(swRes.status, 200);

      // Login page is public and rendered on the same host (never bounced to petung-ai.vercel.app).
      const loginRes = proxy(new NextRequest(`https://${host}/login`, { headers: { host } }));
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.headers.get("location"), null);

      // Protected app path without session redirects to /login on the same host.
      const kasirRes = proxy(new NextRequest(`https://${host}/kasir?demo=1`, { headers: { host } }));
      assert.equal(kasirRes.status, 307);
      assert.equal(kasirRes.headers.get("location"), `https://${host}/login?next=%2Fkasir%3Fdemo%3D1`);
      assert.ok(!String(kasirRes.headers.get("location")).includes("petung-ai"));

      // With a session cookie the app path is served on the same host.
      const loggedInRes = proxy(new NextRequest(`https://${host}/kasir?demo=1`, { headers: { host, cookie: "petung_session=0123456789abcdef0123456789abcdef" } }));
      assert.notEqual(loggedInRes.status, 307);
      assert.equal(loggedInRes.headers.get("location"), null);
    }

    const appRootRes = proxy(new NextRequest("https://app.sebut.id/", { headers: { host: "app.sebut.id" } }));
    assert.equal(appRootRes.status, 307);
    assert.equal(appRootRes.headers.get("location"), "https://app.sebut.id/login");

    // Admin console has its own separate session; customer login redirect must not block it.
    for (const adminPath of ["/admin", "/admin/login", "/admin/vouchers"]) {
      const adminRes = proxy(new NextRequest(`https://www.sebut.id${adminPath}`, { headers: { host: "www.sebut.id" } }));
      assert.notEqual(adminRes.status, 307, adminPath);
      assert.equal(adminRes.headers.get("location"), null, adminPath);
    }
    // Public referral invite links must work without login.
    const inviteRes = proxy(new NextRequest("https://www.sebut.id/r/ABCDEFGH", { headers: { host: "www.sebut.id" } }));
    assert.notEqual(inviteRes.status, 307);
    assert.equal(inviteRes.headers.get("location"), null);
  } finally {
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
  }
});

test("with NEXT_PUBLIC_APP_HOST=app.sebut.id, www keeps landing and redirects app paths to app preserving path, query and referral code", () => {
  const prevAppHost = process.env.NEXT_PUBLIC_APP_HOST;
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.NEXT_PUBLIC_APP_HOST = "app.sebut.id";
  delete process.env.NEXT_PUBLIC_APP_URL;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  try {
    for (const host of ["sebut.id", "www.sebut.id"]) {
      const root = proxy(new NextRequest(`https://${host}/`, { headers: { host } }));
      assert.equal(root.headers.get("x-middleware-rewrite"), `https://${host}/landing`, "landing stays on www");

      for (const path of ["/landing", "/manifest.webmanifest", "/sw.js"]) {
        const res = proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));
        assert.notEqual(res.status, 307, path);
        assert.equal(res.headers.get("location"), null, path);
      }

      const cases: Array<[string, string]> = [
        ["/login", "https://app.sebut.id/login"],
        ["/login?next=%2Fkasir%3Fdemo%3D1", "https://app.sebut.id/login?next=%2Fkasir%3Fdemo%3D1"],
        ["/kasir?demo=1&ref=ABC123", "https://app.sebut.id/kasir?demo=1&ref=ABC123"],
        ["/dashboard?range=weekly", "https://app.sebut.id/dashboard?range=weekly"],
        ["/r/CODE9?utm_source=wa", "https://app.sebut.id/r/CODE9?utm_source=wa"],
        ["/voucher", "https://app.sebut.id/voucher"],
        ["/settings#bantuan", "https://app.sebut.id/settings"],
        ["/admin", "https://app.sebut.id/admin"],
        ["/admin/vouchers", "https://app.sebut.id/admin/vouchers"],
      ];
      for (const [path, expected] of cases) {
        const res = proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));
        assert.equal(res.status, 307, `${host}${path}`);
        assert.equal(res.headers.get("location"), expected, `${host}${path}`);
      }
      // A cookie on www does not prevent redirect to app (cookie is host-only; user logs in once on app).
      const withCookie = proxy(new NextRequest(`https://${host}/kasir`, { headers: { host, cookie: "petung_session=wwwsession" } }));
      assert.equal(withCookie.status, 307);
      assert.equal(withCookie.headers.get("location"), "https://app.sebut.id/kasir");
    }

    // On the app host itself: login is public, root serves the app (login redirect when signed out),
    // protected paths bounce to login on the same host, referral route stays public and is not redirected back to www.
    const appLogin = proxy(new NextRequest("https://app.sebut.id/login?next=%2Fkasir", { headers: { host: "app.sebut.id" } }));
    assert.equal(appLogin.status, 200);
    assert.equal(appLogin.headers.get("location"), null);
    const appRoot = proxy(new NextRequest("https://app.sebut.id/", { headers: { host: "app.sebut.id" } }));
    assert.equal(appRoot.status, 307);
    assert.equal(appRoot.headers.get("location"), "https://app.sebut.id/login");
    const appKasir = proxy(new NextRequest("https://app.sebut.id/kasir?x=1", { headers: { host: "app.sebut.id" } }));
    assert.equal(appKasir.status, 307);
    assert.equal(appKasir.headers.get("location"), "https://app.sebut.id/login?next=%2Fkasir%3Fx%3D1");
    const appReferral = proxy(new NextRequest("https://app.sebut.id/r/CODE9", { headers: { host: "app.sebut.id" } }));
    assert.notEqual(appReferral.status, 307);
    assert.equal(appReferral.headers.get("location"), null);
    const appLoggedIn = proxy(new NextRequest("https://app.sebut.id/kasir", { headers: { host: "app.sebut.id", cookie: "petung_session=0123456789abcdef0123456789abcdef" } }));
    assert.equal(appLoggedIn.status, 200);
    assert.equal(appLoggedIn.headers.get("location"), null);
  } finally {
    if (prevAppHost === undefined) delete process.env.NEXT_PUBLIC_APP_HOST; else process.env.NEXT_PUBLIC_APP_HOST = prevAppHost;
    if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
  }
});

test("proxy marks app/login/admin pages private while landing and PWA static files stay publicly cacheable", () => {
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  try {
    const appLogin = proxy(new NextRequest("https://app.sebut.id/login", { headers: { host: "app.sebut.id" } }));
    assert.match(appLogin.headers.get("cache-control") ?? "", /private, no-cache, no-store/);
    const appPage = proxy(new NextRequest("https://app.sebut.id/kasir", { headers: { host: "app.sebut.id", cookie: "petung_session=0123456789abcdef0123456789abcdef" } }));
    assert.match(appPage.headers.get("cache-control") ?? "", /private, no-cache, no-store/);
    const appDashboard = proxy(new NextRequest("https://app.sebut.id/dashboard", { headers: { host: "app.sebut.id", cookie: "petung_session=0123456789abcdef0123456789abcdef" } }));
    assert.match(appDashboard.headers.get("cache-control") ?? "", /private, no-cache, no-store/);
    const admin = proxy(new NextRequest("https://app.sebut.id/admin/login", { headers: { host: "app.sebut.id" } }));
    assert.match(admin.headers.get("cache-control") ?? "", /private, no-cache, no-store/);
    const appManifest = proxy(new NextRequest("https://app.sebut.id/manifest.webmanifest", { headers: { host: "app.sebut.id" } }));
    assert.equal(appManifest.headers.get("cache-control"), null, "manifest stays public cacheable");
    const appSw = proxy(new NextRequest("https://app.sebut.id/sw.js", { headers: { host: "app.sebut.id" } }));
    assert.equal(appSw.headers.get("cache-control"), null, "service worker stays public cacheable");
    const landingRoot = proxy(new NextRequest("https://www.sebut.id/", { headers: { host: "www.sebut.id" } }));
    assert.equal(landingRoot.headers.get("x-middleware-rewrite"), "https://www.sebut.id/landing");
    assert.equal(landingRoot.headers.get("cache-control"), null, "landing cache headers come from static ISR, not private proxy headers");
    const landingPath = proxy(new NextRequest("https://www.sebut.id/landing", { headers: { host: "www.sebut.id" } }));
    assert.equal(landingPath.headers.get("cache-control"), null);
  } finally {
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
  }
});
