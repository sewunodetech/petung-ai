import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { voiceEvents } from "../src/lib/server/voice-events";
import { GET as transcribeGet, POST as transcribePost } from "../src/app/api/v1/transcribe/route";
import { GET as vouchersGet, POST as vouchersPost } from "../src/app/api/admin/vouchers/route";
import { PATCH as voucherPatch } from "../src/app/api/admin/vouchers/[id]/route";
import { GET as referralsGet } from "../src/app/api/admin/referrals/route";
import { POST as referralSettingsPost } from "../src/app/api/admin/referrals/settings/route";
import { POST as referralCancelPost } from "../src/app/api/admin/referrals/[id]/cancel/route";
import { GET as usersGet } from "../src/app/api/admin/users/route";
import { GET as userGet } from "../src/app/api/admin/users/[id]/route";
import { POST as userAccessPost } from "../src/app/api/admin/users/[id]/access/route";
import { GET as supportGet } from "../src/app/api/admin/support/route";
import { GET as adminPaymentsGet } from "../src/app/api/admin/payments/route";
import { POST as supportReplyPost } from "../src/app/api/admin/support/[id]/reply/route";
import { POST as supportStatusPost } from "../src/app/api/admin/support/[id]/status/route";
import { POST as adminLogin } from "../src/app/api/admin/login/route";
import { POST as adminLogout } from "../src/app/api/admin/logout/route";
import { GET as referralClick } from "../src/app/r/[code]/route";
import { database } from "../src/lib/server/db";
import { ensureAuthTables, handleGoogleCallback, SESSION_COOKIE, startGoogleOAuth, OAUTH_COOKIE } from "../src/lib/server/auth";
import { createAdminUser, ADMIN_COOKIE, login, sessionUser } from "../src/lib/server/admin/auth";
import { growthDatabase } from "../src/lib/server/growth/db";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-growth-api-"));
const ENV = {
  GOOGLE_CLIENT_ID: "growth-client",
  GOOGLE_CLIENT_SECRET: "growth-secret",
  ALLOWED_LOGIN_EMAILS: "lama@warung.id, kedua@warung.id, baru@warung.id, kedaluwarsa@warung.id",
};
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/api.db`, ...ENV });
delete process.env.ACCESS_ENFORCEMENT_ENABLED;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const legacyToken = "l".repeat(48);
const legacyCookie = `${SESSION_COOKIE}=${legacyToken}`;
const adminUsername = "super.admin";
const adminPassword = "password-admin-panjang-123";
let superCookie = "";
let analystCookie = "";
let referrerCookie = "";
let inviteCode = "";
let newUserCookie = "";
let newUserUserId = "";
let expiredCookie = "";
let expiredUserId = "";

function extractCookie(response: Response, name: string): string {
  const raw = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const header of raw) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`));
    if (match) return `${name}=${match[1]}`;
  }
  return "";
}

async function callCookie(cookie: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", endpoint: string, body?: unknown) {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const req = new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](req, {
    params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }),
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

async function callAdmin(route: (request: Request, context?: never) => Promise<Response> | Response, cookie: string, url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const match = url.match(/^\/api\/admin\/[^/]+\/([^/?]+)/);
  const id = match && !["settings"].includes(match[1]) ? decodeURIComponent(match[1]) : "";
  const res = await route(new Request(`http://localhost${url}`, { ...init, headers }), { params: Promise.resolve({ id }) } as never);
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, res };
}

async function adminLoginCookie(username: string, password: string): Promise<string> {
  const form = new FormData();
  form.set("username", username);
  form.set("password", password);
  const res = await adminLogin(new Request("http://localhost/api/admin/login", { method: "POST", body: form }));
  assert.equal(res.status, 303);
  const cookie = extractCookie(res, ADMIN_COOKIE);
  assert.ok(cookie.startsWith(`${ADMIN_COOKIE}=`));
  return cookie;
}

async function oauthLogin(email: string, sub: string, refCode?: string) {
  const startRes = startGoogleOAuth(new Request("https://app.sebut.id/api/auth/google?next=/", {}), ENV);
  const state = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
  const oauthCookie = extractCookie(startRes, OAUTH_COOKIE);
  const cookie = [oauthCookie, refCode ? `sebut_ref=${refCode}` : ""].filter(Boolean).join("; ");
  const cbRes = await handleGoogleCallback(
    new Request(`https://app.sebut.id/api/auth/google/callback?code=x&state=${state}`, { headers: { cookie } }),
    ENV,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.test" });
      return Response.json({ sub, email, email_verified: true, name: email.split("@")[0] });
    },
  );
  assert.equal(cbRes.status, 302);
  const session = extractCookie(cbRes, SESSION_COOKIE);
  assert.ok(session.startsWith(`${SESSION_COOKIE}=`), `login session for ${email}`);
  return session;
}

before(async () => {
  const db = await ensureAuthTables();
  const now = new Date().toISOString();
  // Legacy account exists BEFORE growth migration -> must be grandfathered/exempt.
  await db.batch([
    { sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,?,?,?)", args: ["google:legacy", "lama@warung.id", "Akun Lama", "", now, now] },
    { sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [sha(legacyToken), "google:legacy", Date.now() + 86400_000, now] },
  ], "write");
  await growthDatabase(); // migration runs now: google:legacy is captured in access_exempt
  await createAdminUser(adminUsername, adminPassword, "super_admin", "Super Admin");
  await createAdminUser("analyst.admin", "password-analyst-123", "analyst", "Analyst");
  superCookie = await adminLoginCookie(adminUsername, adminPassword);
  analystCookie = await adminLoginCookie("analyst.admin", "password-analyst-123");
});

after(async () => {
  delete process.env.ACCESS_ENFORCEMENT_ENABLED;
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("admin pages/APIs require a separate admin session; customer login cannot open admin; analyst is read-denied", async () => {
  for (const [route, url] of [
    [vouchersGet, "/api/admin/vouchers"], [referralsGet, "/api/admin/referrals"], [usersGet, "/api/admin/users"],
    [supportGet, "/api/admin/support"],
  ] as const) {
    assert.equal((await callAdmin(route as never, "", url)).status, 401, `anon ${url}`);
    assert.equal((await callAdmin(route as never, legacyCookie, url)).status, 401, `customer cookie ${url}`);
    assert.equal((await callAdmin(route as never, analystCookie, url)).status, 403, `analyst ${url}`);
    assert.equal((await callAdmin(route as never, superCookie, url)).status, 200, `super ${url}`);
  }
  assert.equal((await callAdmin(vouchersPost as never, legacyCookie, "/api/admin/vouchers", { method: "POST", body: JSON.stringify({ code: "HACK", days: 30 }) })).status, 401);
  assert.equal((await callAdmin(userAccessPost as never, legacyCookie, "/api/admin/users/x/access", { method: "POST", body: JSON.stringify({ action: "extend", days: 30, reason: "coba" }) })).status, 401);
  assert.equal((await callAdmin(vouchersPost as never, analystCookie, "/api/admin/vouchers", { method: "POST", body: JSON.stringify({ code: "HACK", days: 30 }) })).status, 403);

  // Admin session cookie is not accepted as a customer session, and vice versa (different cookies).
  assert.ok(!superCookie.includes("petung_session"));
  assert.ok(!legacyCookie.includes(ADMIN_COOKIE));
  const db = await database();
  const logs = await db.execute("SELECT action,admin_username FROM access_log ORDER BY id");
  assert.ok(logs.rows.some((r) => String(r.action) === "login" && String(r.admin_username) === adminUsername));
  assert.ok(logs.rows.some((r) => String(r.action) === "view.vouchers"));

  // Logout invalidates only the admin session.
  const logout = await adminLogout(new Request("http://localhost/api/admin/logout", { method: "POST", headers: { cookie: analystCookie } }));
  assert.equal(logout.status, 303);
  assert.equal((await callAdmin(referralsGet as never, analystCookie, "/api/admin/referrals")).status, 401);
});

test("admin login stays closed while ADMIN_PASSWORD is empty and opens only with the env password", async () => {
  const prevPass = process.env.ADMIN_PASSWORD;
  const prevUser = process.env.ADMIN_USERNAME;
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_USERNAME;
  try {
    assert.equal(await login("admin", "password-env-admin-123", "10.90.0.1"), null);
    process.env.ADMIN_PASSWORD = "pendek";
    assert.equal(await login("admin", "pendek", "10.90.0.2"), null);
    process.env.ADMIN_PASSWORD = "password-env-admin-123";
    const ok = await login("admin", "password-env-admin-123", "10.90.0.3");
    assert.ok(ok?.token);
    assert.equal(ok.user.username, "admin");
    assert.equal(ok.user.role, "super_admin");
    assert.equal((await sessionUser(ok.token))?.username, "admin");
    assert.equal(await login("admin", "password-salah-123", "10.90.0.4"), null);
    const cookie = `${ADMIN_COOKIE}=${ok.token}`;
    assert.equal((await callAdmin(vouchersGet as never, cookie, "/api/admin/vouchers")).status, 200);
    delete process.env.ADMIN_PASSWORD;
    assert.equal(await login("admin", "password-env-admin-123", "10.90.0.5"), null);
  } finally {
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prevPass;
    if (prevUser === undefined) delete process.env.ADMIN_USERNAME; else process.env.ADMIN_USERNAME = prevUser;
  }
});

test("legacy account is grandfathered and voice stays usable even when enforcement is on", async () => {
  const before = await callCookie(legacyCookie, "GET", "v1/access");
  assert.equal(before.status, 200);
  const access = (before.data as { access: { status: string; active: boolean; exempt: boolean } }).access;
  assert.equal(access.status, "exempt");
  assert.equal(access.exempt, true);
  assert.equal(access.active, true);
  assert.equal((before.data as { referral: { code: string } }).referral.code.length, 8);

  process.env.ACCESS_ENFORCEMENT_ENABLED = "1";
  try {
    const voiceTx = await callCookie(legacyCookie, "POST", "v1/transactions", {
      type: "sale", at: new Date().toISOString(), source: "voice",
      items: [{ menuId: "nasi", name: "Nasi", qty: 1, price: 5000 }],
    });
    assert.equal(voiceTx.status, 201);
  } finally {
    delete process.env.ACCESS_ENFORCEMENT_ENABLED;
  }
});

test("referral signup via invite link: attributed on signup; voucher redeem does not reward the referrer (default 28-day reward waits for Paket 1 approval)", async () => {
  // Referrer logs in normally (new account after migration -> not exempt).
  referrerCookie = await oauthLogin("kedua@warung.id", "2002");
  const refAccess = await callCookie(referrerCookie, "GET", "v1/access");
  assert.equal(refAccess.status, 200);
  const referral = (refAccess.data as { referral: { code: string; path: string; rewardDaysDefault: number; rewardOptions: number[] } }).referral;
  inviteCode = referral.code;
  assert.equal(referral.path, `/r/${inviteCode}`);
  assert.equal(referral.rewardDaysDefault, 28);
  assert.deepEqual(referral.rewardOptions, [14, 28, 30]);
  const db = await database();

  // Invite link sets a capture cookie.
  const click = await referralClick(new Request(`https://app.sebut.id/r/${inviteCode}`, {}), { params: Promise.resolve({ code: inviteCode }) });
  assert.equal(click.status, 302);
  assert.match(click.headers.get("set-cookie") ?? "", /sebut_ref=/);

  newUserCookie = await oauthLogin("baru@warung.id", "3003", inviteCode);
  newUserUserId = String((await db.execute({ sql: "SELECT id FROM users WHERE email='baru@warung.id'" })).rows[0].id);
  const profilePut = await callCookie(newUserCookie, "PUT", "v1/settings/profile", { name: "Toko baru", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "081234567890", onboardingComplete: true });
  assert.equal(profilePut.status, 200, "profile API remains allowed before voucher");

  const newAccess = await callCookie(newUserCookie, "GET", "v1/access");
  const data = newAccess.data as { access: { status: string; remainingDays: number; active: boolean }; voucher: { used: boolean }; referral: { code: string } };
  assert.equal(data.access.active, false);
  assert.equal(data.access.status, "none");
  assert.equal(data.access.remainingDays, 0);
  assert.equal(data.voucher.used, false);
  assert.ok(data.referral.code.length === 8);

  // Without access, feature APIs are rejected server-side (not just hidden buttons).
  const blockedTx = await callCookie(newUserCookie, "POST", "v1/transactions", {
    type: "sale", at: new Date().toISOString(), source: "manual",
    items: [{ menuId: "nasi", name: "Nasi", qty: 1, price: 5000 }],
  });
  assert.equal(blockedTx.status, 403);
  assert.match(String((blockedTx.data as { error: string }).error), /Masukkan kode voucher/i);
  // Reads may show the account's own empty store; write and AI APIs stay blocked.
  const emptyMenu = await callCookie(newUserCookie, "GET", "v1/menu");
  assert.equal(emptyMenu.status, 200);
  const emptyTx = await callCookie(newUserCookie, "GET", "v1/transactions");
  assert.equal(emptyTx.status, 200);
  assert.deepEqual(emptyTx.data, []);
  const emptySummary = await callCookie(newUserCookie, "GET", "v1/summary?range=daily");
  assert.equal(emptySummary.status, 200);
  assert.equal((emptySummary.data as { totals: { revenue: number } }).totals.revenue, 0);
  assert.equal((await callCookie(newUserCookie, "PUT", "v1/menu", { items: [] })).status, 403);
  assert.equal((await callCookie(newUserCookie, "POST", "v1/orders/parse", { text: "nasi", context: "kasir" })).status, 403);
  assert.equal((await callCookie(newUserCookie, "POST", "v1/support", { subject: "Bantuan", message: "Tidak bisa pakai voucher" })).status, 201);
  assert.equal((await callCookie(newUserCookie, "GET", "v1/support")).status, 200);

  // Pending referral visible to referrer; empty/new account does not reward referrer yet.
  const pending = (await callCookie(referrerCookie, "GET", "v1/access")).data as { access: { active: boolean }; referral: { pendingCount: number; items: { status: string; rewardDays: number }[] } };
  assert.equal(pending.referral.pendingCount, 1);
  assert.equal(pending.referral.items[0].status, "pending");
  assert.equal(pending.access.active, false);

  // Admin sees same referral pending.
  const beforeList = await callAdmin(referralsGet as never, superCookie, "/api/admin/referrals");
  const beforeItems = (beforeList.data as { items: { referredStoreId?: string; status: string; referredEmail: string }[] }).items;
  const beforeItem = beforeItems.find((r) => Boolean(r.referredStoreId) && r.status === "pending");
  assert.ok(beforeItem);
  assert.equal(beforeItem.referredEmail, "baru@warung.id");

  // Redeeming SEBUT7HARI opens the invited account (7 days) only; it no longer rewards the referrer.
  const redeem = await callCookie(newUserCookie, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(redeem.status, 200);
  const redeemed = redeem.data as { access: { active: boolean; remainingDays: number }; referralReward?: unknown };
  assert.equal(redeemed.access.active, true);
  assert.equal(redeemed.access.remainingDays, 7);
  assert.equal(redeemed.referralReward, undefined, "voucher redeem must not grant the old 14-day referral reward");
  assert.equal((await callCookie(newUserCookie, "GET", "v1/menu")).status, 200);
  const afterRef = (await callCookie(referrerCookie, "GET", "v1/access")).data as { access: { active: boolean; remainingDays: number }; referral: { pendingCount: number; rewardedCount: number; rewardDaysDefault: number; items: { status: string; rewardDays: number }[] } };
  assert.equal(afterRef.access.active, false, "referrer waits for the invited friend's first approved Paket 1 purchase");
  assert.equal(afterRef.access.remainingDays, 0);
  assert.equal(afterRef.referral.pendingCount, 1);
  assert.equal(afterRef.referral.rewardedCount, 0);
  assert.equal(afterRef.referral.items[0].status, "pending");
  assert.equal(afterRef.referral.items[0].rewardDays, 0);
  assert.equal(afterRef.referral.rewardDaysDefault, 28);

  // Reusing the code is rejected with a clear message.
  const reuse = await callCookie(newUserCookie, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(reuse.status, 409);
  assert.match(String((reuse.data as { error: string }).error), /sudah pernah dipakai/i);

  // Admin settings: active default 28; 14 and 30 are accepted, invalid values rejected, and saved value is reflected in user summary.
  const adminRef = await callAdmin(referralsGet as never, superCookie, "/api/admin/referrals");
  assert.equal(adminRef.status, 200);
  assert.equal((adminRef.data as { rewardDays: number }).rewardDays, 28);
  assert.deepEqual((adminRef.data as { rewardOptions: number[] }).rewardOptions, [14, 28, 30]);
  const settings = await callAdmin(referralSettingsPost as never, superCookie, "/api/admin/referrals/settings", { method: "POST", body: JSON.stringify({ rewardDays: 30 }) });
  assert.equal(settings.status, 200);
  assert.equal((settings.data as { rewardDays: number }).rewardDays, 30);
  const afterSettings = (await callCookie(referrerCookie, "GET", "v1/access")).data as { access: { active: boolean }; referral: { items: { status: string; rewardDays: number }[]; rewardDaysDefault: number } };
  assert.equal(afterSettings.access.active, false);
  assert.equal(afterSettings.referral.items[0].status, "pending");
  assert.equal(afterSettings.referral.items[0].rewardDays, 0);
  assert.equal(afterSettings.referral.rewardDaysDefault, 30);
  const badSettings = await callAdmin(referralSettingsPost as never, superCookie, "/api/admin/referrals/settings", { method: "POST", body: JSON.stringify({ rewardDays: 20 }) });
  assert.equal(badSettings.status, 400);
  assert.match(String((badSettings.data as { error: string }).error), /14, 28, atau 30/);
  const restored = await callAdmin(referralSettingsPost as never, superCookie, "/api/admin/referrals/settings", { method: "POST", body: JSON.stringify({ rewardDays: 28 }) });
  assert.equal(restored.status, 200);
  assert.equal((restored.data as { rewardDays: number }).rewardDays, 28);
  const afterRestore = (await callCookie(referrerCookie, "GET", "v1/access")).data as { referral: { rewardDaysDefault: number } };
  assert.equal(afterRestore.referral.rewardDaysDefault, 28);

  // Admin user list shows full email and masked phone, plus access status.
  const usersList = await callAdmin(usersGet as never, superCookie, "/api/admin/users?q=baru");
  assert.equal(usersList.status, 200);
  const usersData = usersList.data as { items: { userId: string; email: string; phoneMasked: string; storeName: string; access: { active: boolean; remainingDays: number } }[] };
  const newRow = usersData.items.find((u) => u.userId === newUserUserId);
  assert.ok(newRow);
  assert.equal(newRow.email, "baru@warung.id");
  assert.equal(newRow.phoneMasked, "0812****90");
  assert.equal(newRow.storeName, "Toko baru");
  assert.ok(!JSON.stringify(usersList.data).includes("081234567890"));
  assert.equal((await callAdmin(userGet as never, superCookie, `/api/admin/users/${newUserUserId}`)).status, 200);

  // Admin cancel a pending referral with reason: referrer gets nothing, invited keeps voucher days.
  const refList = await callAdmin(referralsGet as never, superCookie, "/api/admin/referrals");
  const row = (refList.data as { items: { id: string; status: string; referredStoreId: string }[] }).items.find((r) => r.status === "pending" && Boolean(r.referredStoreId));
  assert.ok(row);
  const cancelled = await callAdmin(referralCancelPost as never, superCookie, `/api/admin/referrals/${row.id}/cancel`, { method: "POST", body: JSON.stringify({ reason: "uji pembatalan" }) });
  assert.equal(cancelled.status, 200);
  const afterCancel = (await callCookie(referrerCookie, "GET", "v1/access")).data as { access: { active: boolean }; referral: { items: { status: string; cancelReason: string }[] } };
  assert.equal(afterCancel.access.active, false);
  assert.equal(afterCancel.referral.items[0].status, "cancelled");
  assert.equal(afterCancel.referral.items[0].cancelReason, "uji pembatalan");
  const invitedAfterCancel = (await callCookie(newUserCookie, "GET", "v1/access")).data as { access: { active: boolean; remainingDays: number } };
  assert.equal(invitedAfterCancel.access.active, true);
  assert.equal(invitedAfterCancel.access.remainingDays, 7);
});

test("voucher redeem via API enforces validation and admin voucher endpoints work", async () => {
  expiredCookie = await oauthLogin("kedaluwarsa@warung.id", "4004");
  const accountDb = await database();
  expiredUserId = String((await accountDb.execute({ sql: "SELECT id FROM users WHERE email='kedaluwarsa@warung.id'" })).rows[0].id);
  const created = await callAdmin(vouchersPost as never, superCookie, "/api/admin/vouchers", {
    method: "POST", body: JSON.stringify({ code: "api promo", days: 3, active: true, maxUses: 2, validFrom: "", validUntil: "" }),
  });
  assert.equal(created.status, 201);
  const voucher = (created.data as { voucher: { id: string; code: string } }).voucher;
  assert.equal(voucher.code, "APIPROMO");
  const patched = await callAdmin(voucherPatch as never, superCookie, `/api/admin/vouchers/${voucher.id}`, {
    method: "PATCH", body: JSON.stringify({ active: false }),
  });
  assert.equal(patched.status, 200);
  assert.equal((patched.data as { voucher: { active: boolean } }).voucher.active, false);
  const off = await callCookie(expiredCookie, "POST", "v1/vouchers/redeem", { code: "apipromo" });
  assert.equal(off.status, 400);
  assert.match(String((off.data as { error: string }).error), /tidak aktif/i);
  const on = await callAdmin(voucherPatch as never, superCookie, `/api/admin/vouchers/${voucher.id}`, { method: "PATCH", body: JSON.stringify({ active: true }) });
  assert.equal(on.status, 200);
  const ok = await callCookie(expiredCookie, "POST", "v1/vouchers/redeem", { code: "  api promo " });
  assert.equal(ok.status, 200);
  assert.equal((ok.data as { access: { remainingDays: number } }).access.remainingDays, 3);
  const again = await callCookie(expiredCookie, "POST", "v1/vouchers/redeem", { code: "APIPROMO" });
  assert.equal(again.status, 409);

  const list = await callAdmin(vouchersGet as never, superCookie, "/api/admin/vouchers");
  assert.equal(list.status, 200);
  const redemptions = (list.data as { redemptions: { storeId: string; code: string; email: string; remainingDays: number; status: string }[] }).redemptions;
  assert.ok(redemptions.some((r) => r.code === "APIPROMO" && r.remainingDays === 3 && r.status === "active" && r.email === "kedaluwarsa@warung.id"));

  // Admin extend + revoke via API with reason, audit logged.
  const extend = await callAdmin(userAccessPost as never, superCookie, `/api/admin/users/${expiredUserId}/access`, {
    method: "POST", body: JSON.stringify({ action: "extend", days: 4, reason: "kompensasi" }),
  });
  assert.equal(extend.status, 200);
  assert.equal((extend.data as { access: { remainingDays: number } }).access.remainingDays, 7);
  const revokeNoReason = await callAdmin(userAccessPost as never, superCookie, `/api/admin/users/${expiredUserId}/access`, {
    method: "POST", body: JSON.stringify({ action: "revoke", reason: "" }),
  });
  assert.equal(revokeNoReason.status, 400);
  const revoke = await callAdmin(userAccessPost as never, superCookie, `/api/admin/users/${expiredUserId}/access`, {
    method: "POST", body: JSON.stringify({ action: "revoke", reason: "penyalahgunaan" }),
  });
  assert.equal(revoke.status, 200);
  const after = (await callCookie(expiredCookie, "GET", "v1/access")).data as { access: { active: boolean; revokeReason: string } };
  assert.equal(after.access.active, false);
  assert.equal(after.access.revokeReason, "penyalahgunaan");

  const logs = await db().then((client) => client.execute("SELECT action,target FROM access_log ORDER BY id DESC LIMIT 10"));
  const actions = logs.rows.map((r) => String(r.action));
  assert.ok(actions.includes("user.access.extend"));
  assert.ok(actions.includes("user.access.revoke"));
  assert.ok(actions.includes("voucher.create"));
  assert.ok(actions.includes("voucher.update"));
});

function db() { return database(); }

test("support via APIs: user sends, admin lists full email, replies and changes status", async () => {
  const created = await callCookie(expiredCookie, "POST", "v1/support", { subject: "Error simpan", message: "Transaksi gagal disimpan terus." });
  assert.equal(created.status, 201);
  const ticketId = (created.data as { id: string }).id;
  const mine = await callCookie(expiredCookie, "GET", "v1/support");
  assert.equal(mine.status, 200);
  assert.equal((mine.data as { id: string }[])[0].id, ticketId);

  const list = await callAdmin(supportGet as never, superCookie, "/api/admin/support");
  assert.equal(list.status, 200);
  const tickets = (list.data as { items: { id: string; email: string; phoneMasked: string; status: string; messages: { sender: string; body: string }[] }[] }).items;
  const ticket = tickets.find((t) => t.id === ticketId)!;
  assert.equal(ticket.email, "kedaluwarsa@warung.id");
  assert.equal(ticket.status, "new");

  const reply = await callAdmin(supportReplyPost as never, superCookie, `/api/admin/support/${ticketId}/reply`, { method: "POST", body: JSON.stringify({ message: "Sudah kami periksa, coba lagi ya." }) });
  assert.equal(reply.status, 200);
  let updated = (await callCookie(expiredCookie, "GET", "v1/support")).data as { status: string; messages: { sender: string; body: string }[] }[];
  assert.equal(updated[0].status, "in_progress");
  assert.equal(updated[0].messages.at(-1)?.sender, "admin");
  const done = await callAdmin(supportStatusPost as never, superCookie, `/api/admin/support/${ticketId}/status`, { method: "POST", body: JSON.stringify({ status: "done" }) });
  assert.equal(done.status, 200);
  updated = (await callCookie(expiredCookie, "GET", "v1/support")).data as typeof updated;
  assert.equal(updated[0].status, "done");
  const userReply = await callCookie(expiredCookie, "POST", `v1/support/${ticketId}/messages`, { message: "Masih error setelah dicoba lagi." });
  assert.equal(userReply.status, 201);
  assert.equal((userReply.data as { status: string }).status, "new");
  const invalid = await callAdmin(supportStatusPost as never, superCookie, `/api/admin/support/${ticketId}/status`, { method: "POST", body: JSON.stringify({ status: "nope" }) });
  assert.equal(invalid.status, 400);
});

test("access gating is always enforced: expired account is read-only (history opens, new recordings are locked)", async () => {
  // Expired user was revoked in previous test (non-exempt, no active access).
  delete process.env.ACCESS_ENFORCEMENT_ENABLED;
  assert.equal((await callCookie(expiredCookie, "GET", "v1/transactions")).status, 200);
  assert.equal((await callCookie(expiredCookie, "GET", "v1/menu")).status, 200);

  // Data reads and history remain available without any env switch.
  assert.equal((await callCookie(expiredCookie, "GET", "v1/summary?range=daily")).status, 200);
  assert.equal((await callCookie(expiredCookie, "GET", "v1/support")).status, 200);
  assert.equal((await callCookie(expiredCookie, "GET", "v1/access")).status, 200);
  assert.equal((await callCookie(expiredCookie, "PUT", "v1/settings/profile", { name: "Toko Kedaluwarsa", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true })).status, 200);
  const voiceEventsRead = await voiceEvents(new Request("http://localhost/api/v1/voice-events", {
    headers: { cookie: expiredCookie, "x-voice-key": "c".repeat(64), origin: "http://localhost" },
  }));
  assert.equal(voiceEventsRead.status, 200);

  // Writes/new recordings are blocked (even when ACCESS_ENFORCEMENT_ENABLED is explicitly 0).
  process.env.ACCESS_ENFORCEMENT_ENABLED = "0";
  try {
    for (const [endpoint, body] of [
      ["v1/orders/parse", { text: "nasi satu", context: "kasir" }],
      ["v1/owner/batches", { batchId: "x", at: new Date().toISOString(), transcript: "nasi", catalog: [], entries: [] }],
      ["v1/owner/batches/summarize", { batchId: "x", text: "nasi", catalog: [] }],
      ["v1/transactions", { type: "sale", at: new Date().toISOString(), source: "voice", items: [{ menuId: "nasi", name: "Nasi", qty: 1, price: 5000 }] }],
      ["v1/transactions", { type: "sale", at: new Date().toISOString(), source: "manual", items: [{ menuId: "nasi", name: "Nasi", qty: 1, price: 5000 }] }],
      ["v1/transactions", { type: "belanja_modal", at: new Date().toISOString(), source: "receipt", items: [{ name: "Beras", qty: 1, price: 10000 }] }],
      ["v1/menu", { items: [] }],
      ["v1/stores", { name: "Toko Baru", city: "", openingTime: "07:00", closingTime: "21:00" }],
    ] as const) {
      const res = await callCookie(expiredCookie, endpoint === "v1/menu" ? "PUT" : "POST", endpoint, body);
      assert.equal(res.status, 403, `${endpoint} should be read-only`);
      assert.match(String((res.data as { error: string }).error), /Masa gratis sudah habis/i);
    }
    const transcribe = await transcribePost(new Request("http://localhost/api/v1/transcribe", { method: "POST", headers: { cookie: expiredCookie } }));
    assert.equal(transcribe.status, 403);
    assert.match(String((await transcribe.json() as { error: string }).error), /Masa gratis sudah habis/i);
    const receipt = await POST(new Request("http://localhost/api/v1/receipts/parse", { method: "POST", headers: { cookie: expiredCookie }, body: new FormData() }), {
      params: Promise.resolve({ path: ["v1", "receipts", "parse"] }),
    });
    assert.equal(receipt.status, 403);
    assert.equal((await transcribeGet(new Request("http://localhost/api/v1/transcribe", { headers: { cookie: expiredCookie } }))).status, 200);
  } finally {
    delete process.env.ACCESS_ENFORCEMENT_ENABLED;
  }
});

test("admin email endpoints reject anonymous, customer, and analyst sessions without leaking email", async () => {
  const routes: [never, string][] = [
    [usersGet as never, "/api/admin/users?q=baru"],
    [userGet as never, `/api/admin/users/${newUserUserId}`],
    [vouchersGet as never, "/api/admin/vouchers"],
    [referralsGet as never, "/api/admin/referrals"],
    [supportGet as never, "/api/admin/support"],
    [adminPaymentsGet as never, "/api/admin/payments"],
  ];
  const freshAnalystCookie = await adminLoginCookie("analyst.admin", "password-analyst-123");
  for (const [route, url] of routes) {
    for (const [cookie, expected] of [["", 401], [legacyCookie, 401], [newUserCookie, 401], [analystCookie, 401], [freshAnalystCookie, 403]] as const) {
      const res = await callAdmin(route, cookie, url);
      assert.equal(res.status, expected, `${url} with cookie ${cookie ? "non-admin" : "empty"}`);
      assert.ok(!JSON.stringify(res.data).includes("baru@warung.id"), `${url} does not leak email on rejection`);
    }
    const ok = await callAdmin(route, superCookie, url);
    assert.equal(ok.status, 200, `super admin allowed for ${url}`);
  }
});
