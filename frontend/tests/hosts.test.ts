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
