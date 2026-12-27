import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { APP_URL, LANDING_URL, appUrl, isDashboardHost, isLandingHost, landingUrl, safeRedirectTarget } from "../src/lib/hosts";
import { proxy } from "../src/proxy";

test("hosts defaults route main app to https://app.sebut.id and landing to https://sebut.id", () => {
  assert.equal(APP_URL, "https://app.sebut.id");
  assert.equal(appUrl("/"), "https://app.sebut.id/");
  assert.equal(appUrl("/dashboard"), "https://app.sebut.id/dashboard");
  assert.equal(appUrl("kasir"), "https://app.sebut.id/kasir");

  assert.equal(LANDING_URL, "https://sebut.id");
  assert.equal(landingUrl("/"), "https://sebut.id/");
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

test("safeRedirectTarget blocks self and landing-host redirect loops", () => {
  assert.equal(safeRedirectTarget("https://app.sebut.id/login", "www.sebut.id"), "https://app.sebut.id/login");
  assert.equal(safeRedirectTarget("https://www.sebut.id/login", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("https://www.sebut.id/login", "www.sebut.id:443"), null);
  assert.equal(safeRedirectTarget("https://sebut.id/kasir", "www.sebut.id"), null);
  assert.equal(safeRedirectTarget("not a url", "www.sebut.id"), null);
});

test("isDashboardHost does not match landing or main app hosts", () => {
  assert.equal(isDashboardHost("sebut.id"), false);
  assert.equal(isDashboardHost("app.sebut.id"), false);
});

test("proxy serves landing publicly on sebut.id root and redirects app paths to app.sebut.id", () => {
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  try {
    const rootRes = proxy(new NextRequest("https://sebut.id/", { headers: { host: "sebut.id" } }));
    assert.equal(rootRes.headers.get("x-middleware-rewrite"), "https://sebut.id/landing");

    const manifestRes = proxy(new NextRequest("https://sebut.id/manifest.webmanifest", { headers: { host: "sebut.id" } }));
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers.get("location"), null);

    const swRes = proxy(new NextRequest("https://sebut.id/sw.js", { headers: { host: "sebut.id" } }));
    assert.equal(swRes.status, 200);

    const kasirRes = proxy(new NextRequest("https://sebut.id/kasir?demo=1", { headers: { host: "sebut.id" } }));
    assert.equal(kasirRes.status, 307);
    assert.equal(kasirRes.headers.get("location"), "https://app.sebut.id/kasir?demo=1");

    const appRootRes = proxy(new NextRequest("https://app.sebut.id/", { headers: { host: "app.sebut.id" } }));
    assert.equal(appRootRes.status, 307);
    assert.equal(appRootRes.headers.get("location"), "https://app.sebut.id/login");

    // Admin console has its own separate session; customer login redirect must not block it.
    for (const adminPath of ["/admin", "/admin/login", "/admin/vouchers"]) {
      const adminRes = proxy(new NextRequest(`https://app.sebut.id${adminPath}`, { headers: { host: "app.sebut.id" } }));
      assert.notEqual(adminRes.status, 307, adminPath);
      assert.equal(adminRes.headers.get("location"), null, adminPath);
    }
    // Public referral invite links must work without login.
    const inviteRes = proxy(new NextRequest("https://app.sebut.id/r/ABCDEFGH", { headers: { host: "app.sebut.id" } }));
    assert.notEqual(inviteRes.status, 307);
    assert.equal(inviteRes.headers.get("location"), null);
  } finally {
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
  }
});
