import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { POST as adminLoginPost } from "../src/app/api/admin/login/route";
import { GET as adminVouchersGet } from "../src/app/api/admin/vouchers/route";
import { database } from "../src/lib/server/db";
import { ensureAuthTables, handleGoogleCallback, OAUTH_COOKIE, SESSION_COOKIE, startGoogleOAuth, handleLogout } from "../src/lib/server/auth";
import { growthDatabase } from "../src/lib/server/growth/db";
import { createVoucher } from "../src/lib/server/growth/voucher";
import { storeIdForUser } from "../src/lib/server/ids";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-access-gate-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/test.db`,
  GOOGLE_CLIENT_ID: "gate-client",
  GOOGLE_CLIENT_SECRET: "gate-secret",
  LOGIN_ACCESS_MODE: "open",
  ALLOWED_LOGIN_EMAILS: "",
});
delete process.env.AUTH_ALLOWED_EMAILS;
delete process.env.AUTH_COOKIE_DOMAIN;
delete process.env.ACCESS_ENFORCEMENT_ENABLED;
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_USERNAME;

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

function extractCookie(response: Response, name: string): string {
  const headers = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const header of headers) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`));
    if (match && match[1]) return `${name}=${match[1]}`;
  }
  return "";
}

async function call(cookie: string, method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

/** Runs the real open-mode Google callback with a mocked Google token/userinfo. */
async function oauthLogin(email: string, sub: string, refCode = "") {
  const start = startGoogleOAuth(new Request("https://www.sebut.id/api/auth/google?next=%2Fkasir"), process.env);
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location")!);
  assert.equal(loc.hostname, "accounts.google.com");
  const state = loc.searchParams.get("state")!;
  const oauth = extractCookie(start, OAUTH_COOKIE);
  const cookie = [oauth, refCode ? `sebut_ref=${refCode}` : ""].filter(Boolean).join("; ");
  const callback = await handleGoogleCallback(
    new Request(`https://www.sebut.id/api/auth/google/callback?code=open&state=${state}`, { headers: { cookie } }),
    process.env,
    async (input) => {
      if (String(input).includes("/token")) return Response.json({ access_token: "ya29.gate" });
      return Response.json({ sub, email, email_verified: true, name: email.split("@")[0] });
    },
  );
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), "https://www.sebut.id/kasir", "new account lands directly on /kasir");
  const session = extractCookie(callback, SESSION_COOKIE);
  assert.ok(session.startsWith(`${SESSION_COOKIE}=`));
  return { cookie: session, userId: `google:${sub}`, storeId: storeIdForUser(`google:${sub}`) };
}

let cookieA = "";
let cookieB = "";
let cookieC = "";
let userA = "";
let userB = "";
let userC = "";
let storeA = "";
let storeB = "";
let storeC = "";
let txA = "";

before(async () => {
  const db = await database();
  // 128 legacy rows exist before tenancy/growth migrations and belong to nobody.
  const now = new Date().toISOString();
  const statements = [];
  for (let i = 0; i < 128; i++) {
    const id = createHash("sha256").update(`legacy-${i}`).digest("hex").slice(0, 32);
    statements.push({
      sql: `INSERT INTO transactions(id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      args: [id, "sale", "2026-12-01T10:00:00+07:00", "2026-12-01T03:00:00.000000000Z", JSON.stringify([{ name: "Nasi Lama", qty: 1, price: 5000 }]), 5000, "manual", `legacy-${i}`, "", "", now],
    });
  }
  await db.batch(statements, "write");
  await ensureAuthTables();
  await growthDatabase(); // migrates tenancy_v1 + growth_v1 + ai_limits_v1; no users yet so no exceptions
  const legacyCount = await db.execute("SELECT count(*) n FROM transactions WHERE store_id='' OR user_id=''");
  assert.equal(Number(legacyCount.rows[0].n), 128);
  const exempt = await db.execute("SELECT count(*) n FROM access_exempt");
  assert.equal(Number(exempt.rows[0].n), 0);

  await createVoucher({ code: "RAHASIA5", days: 5, active: true, maxUses: null, validFrom: "", validUntil: "" }, "test");

  const a = await oauthLogin("akun-a@contoh.id", "gate-a");
  const b = await oauthLogin("akun-b@contoh.id", "gate-b");
  cookieA = a.cookie; userA = a.userId; storeA = a.storeId;
  cookieB = b.cookie; userB = b.userId; storeB = b.storeId;
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("open login: new accounts start with no access, empty store, and cannot see 128 legacy transactions", async () => {
  // /v1/access is always allowed so the voucher page can load.
  for (const [cookie] of [[cookieA], [cookieB]] as const) {
    const access = await call(cookie, "GET", "v1/access");
    assert.equal(access.status, 200);
    const a = access.data as { access: { status: string; active: boolean }; voucher: { used: boolean } };
    assert.equal(a.access.status, "none");
    assert.equal(a.access.active, false);
    assert.equal(a.voucher.used, false);
  }
  // Read APIs may return the account's own empty data; write and AI APIs are rejected (403) without access.
  const readMenu = await call(cookieA, "GET", "v1/menu");
  assert.equal(readMenu.status, 200);
  assert.ok(Array.isArray(readMenu.data));
  const readTx = await call(cookieA, "GET", "v1/transactions");
  assert.equal(readTx.status, 200);
  assert.deepEqual(readTx.data, []);
  const readSummary = await call(cookieA, "GET", "v1/summary?range=daily");
  assert.equal(readSummary.status, 200);
  assert.equal((readSummary.data as { totals: { revenue: number } }).totals.revenue, 0);
  assert.equal((await call(cookieA, "GET", "v1/stores")).status, 200);
  for (const [method, endpoint, body] of [
    ["PUT", "v1/menu", { items: [] }],
    ["POST", "v1/transactions", { type: "sale", at: new Date().toISOString(), source: "manual", items: [{ name: "X", qty: 1, price: 1000 }] }],
    ["POST", "v1/orders/parse", { text: "nasi", context: "kasir" }],
    ["POST", "v1/receipts/parse", {}],
    ["POST", "v1/owner/batches", { batchId: "b", at: new Date().toISOString(), transcript: "nasi", catalog: [], entries: [] }],
  ] as const) {
    const res = await call(cookieA, method, endpoint, body);
    assert.equal(res.status, 403, `${method} ${endpoint}`);
    assert.match(String((res.data as { error: string }).error), /Masukkan kode voucher/i);
  }
  // Allowed before access: voucher redeem, support, profile, access, logout (checked separately).
  assert.equal((await call(cookieA, "PUT", "v1/settings/profile", { name: "Toko A", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true })).status, 200);
  assert.equal((await call(cookieA, "POST", "v1/support", { subject: "Tanya voucher", message: "Bagaimana pakai kode voucher?" })).status, 201);
  assert.equal((await call(cookieA, "GET", "v1/support")).status, 200);

  // A wrong code gives a clear error; A then redeems a 5-day voucher, B a 7-day voucher.
  const wrong = await call(cookieA, "POST", "v1/vouchers/redeem", { code: "KODESALAH" });
  assert.equal(wrong.status, 404);
  assert.match(String((wrong.data as { error: string }).error), /tidak ditemukan/i);
  const redeemA = await call(cookieA, "POST", "v1/vouchers/redeem", { code: "RAHASIA5" });
  assert.equal(redeemA.status, 200);
  assert.equal((redeemA.data as { access: { remainingDays: number } }).access.remainingDays, 5);
  const redeemB = await call(cookieB, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(redeemB.status, 200);
  assert.equal((redeemB.data as { access: { remainingDays: number } }).access.remainingDays, 7);
  const reuse = await call(cookieA, "POST", "v1/vouchers/redeem", { code: "RAHASIA5" });
  assert.equal(reuse.status, 409);
  assert.match(String((reuse.data as { error: string }).error), /sudah pernah dipakai/i);

  // New account's store starts empty — none of the 128 legacy rows are visible.
  const listA = await call(cookieA, "GET", "v1/transactions");
  assert.equal(listA.status, 200);
  assert.deepEqual(listA.data, []);
  const summaryA = await call(cookieA, "GET", "v1/summary?range=daily");
  assert.equal((summaryA.data as { totals: { revenue: number } }).totals.revenue, 0);
  const menuA = await call(cookieA, "GET", "v1/menu");
  assert.equal(menuA.status, 200);
  assert.ok(Array.isArray(menuA.data));
  assert.ok(!(menuA.data as { id: string }[]).some((item) => item.id.startsWith("legacy")));
});

test("account B cannot read, change, or delete A's menu, transactions, receipts/notes, reports, voucher, or referral", async () => {
  // Menu
  const menuA = [{ id: "rahasia-a", name: "Menu Rahasia A", price: 12345, category: "nasi", aliases: ["rahasia"], active: true }];
  assert.equal((await call(cookieA, "PUT", "v1/menu", { items: menuA })).status, 200);
  const menuB = await call(cookieB, "GET", "v1/menu");
  assert.ok(!(menuB.data as { id: string }[]).some((item) => item.id === "rahasia-a"));
  assert.equal((await call(cookieB, "GET", `v1/menu?storeId=${storeA}&includeArchived=1`)).status, 200);
  assert.ok(!((await call(cookieB, "GET", `v1/menu?storeId=${storeA}&includeArchived=1`)).data as { id: string }[]).some((item) => item.id === "rahasia-a"));
  assert.equal((await call(cookieB, "PUT", "v1/menu", { items: [{ id: "menu-b", name: "Menu B", price: 5000, category: "minuman", aliases: [], active: true }] })).status, 200);
  assert.equal(((await call(cookieA, "GET", "v1/menu")).data as { id: string }[]).map((item) => item.id).join(","), "rahasia-a");

  // Transactions (including receipt-source and a "bon"/kasbon note) and reports
  const createdSale = await call(cookieA, "POST", "v1/transactions", {
    type: "sale", at: "2026-12-28T09:00:00+07:00", source: "manual", paymentMethod: "tunai",
    items: [{ menuId: "rahasia-a", name: "x", qty: 2, price: 1 }], note: "bon Bu Ani (kasbon) A",
  });
  assert.equal(createdSale.status, 201);
  txA = (createdSale.data as { id: string }).id;
  assert.equal((createdSale.data as { total: number }).total, 24690);
  const createdReceipt = await call(cookieA, "POST", "v1/transactions", {
    type: "belanja_modal", at: "2026-12-28T09:10:00+07:00", source: "receipt",
    items: [{ name: "Beras Rahasia A", qty: 1, price: 70000 }], note: "struk A",
  });
  assert.equal(createdReceipt.status, 201);
  const receiptA = (createdReceipt.data as { id: string }).id;

  assert.equal((await call(cookieB, "GET", "v1/transactions")).status, 200);
  assert.deepEqual((await call(cookieB, "GET", "v1/transactions")).data, []);
  assert.deepEqual((await call(cookieB, "GET", `v1/transactions?storeId=${storeA}`)).data, []);
  assert.equal((await call(cookieB, "PATCH", `v1/transactions/${txA}`, { note: "diubah B" })).status, 404);
  assert.equal((await call(cookieB, "DELETE", `v1/transactions/${txA}`)).status, 404);
  assert.equal((await call(cookieB, "PATCH", `v1/transactions/${receiptA}`, { note: "diubah B" })).status, 404);
  assert.equal((await call(cookieB, "DELETE", `v1/transactions/${receiptA}`)).status, 404);

  const listA = (await call(cookieA, "GET", "v1/transactions")).data as { id: string; note?: string }[];
  assert.deepEqual(listA.map((row) => row.id).sort(), [txA, receiptA].sort());
  const summaryA = (await call(cookieA, "GET", "v1/summary?range=daily")).data as { totals: { revenue: number; belanjaModal: number } };
  assert.equal(summaryA.totals.revenue, 24690);
  assert.equal(summaryA.totals.belanjaModal, 70000);
  const summaryB = (await call(cookieB, "GET", "v1/summary?range=daily")).data as { totals: { revenue: number; belanjaModal: number } };
  assert.equal(summaryB.totals.revenue, 0);
  assert.equal(summaryB.totals.belanjaModal, 0);

  // Voucher + referral data isolation
  const accessA = (await call(cookieA, "GET", "v1/access")).data as { voucher: { used: boolean; code: string }; referral: { code: string; items: unknown[] } };
  const accessB = (await call(cookieB, "GET", "v1/access")).data as { voucher: { used: boolean; code: string }; referral: { code: string; items: unknown[] } };
  assert.equal(accessA.voucher.code, "RAHASIA5");
  assert.equal(accessB.voucher.code, "SEBUT7HARI");
  assert.notEqual(accessB.voucher.code, "RAHASIA5");
  assert.notEqual(accessA.referral.code, accessB.referral.code);
  assert.deepEqual(accessB.referral.items, []);

  // New account C signs up with A's referral link; B sees nothing, A sees pending.
  // C's voucher redeem no longer rewards A: referral stays pending until C's first paid package is approved.
  const c = await oauthLogin("akun-c@contoh.id", "gate-c", accessA.referral.code);
  cookieC = c.cookie; userC = c.userId; storeC = c.storeId;
  const accessCBefore = (await call(cookieC, "GET", "v1/access")).data as { access: { status: string } };
  assert.equal(accessCBefore.access.status, "none");
  const aPending = (await call(cookieA, "GET", "v1/access")).data as { access: { remainingDays: number }; referral: { pendingCount: number } };
  assert.equal(aPending.referral.pendingCount, 1);
  const bAfterC = (await call(cookieB, "GET", "v1/access")).data as { access: { remainingDays: number }; referral: { pendingCount: number; items: unknown[] } };
  assert.equal(bAfterC.referral.pendingCount, 0);
  assert.deepEqual(bAfterC.referral.items, []);
  assert.equal(bAfterC.access.remainingDays, 7);

  const redeemC = await call(cookieC, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(redeemC.status, 200);
  assert.equal((redeemC.data as { access: { remainingDays: number } }).access.remainingDays, 7);
  const aAfterC = (await call(cookieA, "GET", "v1/access")).data as { access: { active: boolean; remainingDays: number }; referral: { pendingCount: number; rewardedCount: number } };
  assert.equal(aAfterC.access.active, true, "A keeps its own voucher days");
  assert.equal(aAfterC.access.remainingDays, 5);
  assert.equal(aAfterC.referral.pendingCount, 1, "referral waits for C's first approved package purchase");
  assert.equal(aAfterC.referral.rewardedCount, 0);
  const bAfterReward = (await call(cookieB, "GET", "v1/access")).data as { access: { remainingDays: number }; referral: { pendingCount: number } };
  assert.equal(bAfterReward.referral.pendingCount, 0);
  assert.equal(bAfterReward.access.remainingDays, 7);

  // Customer sessions cannot open admin APIs; admin login is closed without ADMIN_PASSWORD.
  assert.equal((await call(cookieA, "GET", "api/admin/vouchers")).status, 404); // not a v1 feature endpoint
  const adminApi = await adminVouchersGet(new Request("http://localhost/api/admin/vouchers", { headers: { cookie: cookieA } }));
  assert.equal(adminApi.status, 401);
  const form = new FormData();
  form.set("username", "admin");
  form.set("password", "salah-password-123");
  const adminLogin = await adminLoginPost(new Request("http://localhost/api/admin/login", { method: "POST", body: form }));
  assert.equal(adminLogin.status, 303);
  assert.equal(adminLogin.headers.get("location"), "/admin/login?error=1");
  assert.ok(!(adminLogin.headers.getSetCookie?.() ?? []).some((value) => value.startsWith("sebut_admin_session=")));
});

test("expired account keeps history readable, new writes blocked; logout clears session", async () => {
  // Force A's access to expire in the DB.
  const db = await database();
  await db.execute({ sql: "UPDATE store_access SET expires_at=? WHERE store_id=?", args: ["2026-12-27T00:00:00.000Z", storeA] });

  const accessA = await call(cookieA, "GET", "v1/access");
  assert.equal(accessA.status, 200);
  const state = accessA.data as { access: { status: string; active: boolean; remainingDays: number } };
  assert.equal(state.access.status, "expired");
  assert.equal(state.access.active, false);
  assert.equal(state.access.remainingDays, 0);

  // History/report/menu reads remain available.
  const listA = await call(cookieA, "GET", "v1/transactions");
  assert.equal(listA.status, 200);
  assert.equal((listA.data as unknown[]).length, 2);
  assert.equal((await call(cookieA, "GET", "v1/summary?range=daily")).status, 200);
  assert.equal((await call(cookieA, "GET", "v1/menu")).status, 200);
  assert.equal((await call(cookieA, "GET", "v1/support")).status, 200);
  assert.equal((await call(cookieA, "PUT", "v1/settings/profile", { name: "Toko A", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true })).status, 200);
  assert.equal((await call(cookieA, "POST", "v1/support", { subject: "Masa habis", message: "Riwayat masih bisa dibuka." })).status, 201);

  // New writes/recordings are rejected.
  for (const [method, endpoint, body] of [
    ["POST", "v1/transactions", { type: "sale", at: new Date().toISOString(), source: "manual", items: [{ name: "X", qty: 1, price: 1000 }] }],
    ["PATCH", `v1/transactions/${txA}`, { note: "ubah" }],
    ["DELETE", `v1/transactions/${txA}`, undefined],
    ["PUT", "v1/menu", { items: [] }],
    ["POST", "v1/orders/parse", { text: "nasi", context: "kasir" }],
    ["POST", "v1/owner/batches", { batchId: "b", at: new Date().toISOString(), transcript: "nasi", catalog: [], entries: [] }],
    ["POST", "v1/receipts/parse", {}],
  ] as const) {
    const res = await call(cookieA, method, endpoint, body);
    assert.equal(res.status, 403, `${method} ${endpoint}`);
    assert.match(String((res.data as { error: string }).error), /Masa gratis sudah habis/i);
  }
  // Active B is unaffected by A's expiry.
  assert.equal((await call(cookieB, "POST", "v1/transactions", { type: "sale", at: new Date().toISOString(), source: "manual", items: [{ menuId: "menu-b", qty: 1 }] })).status, 201);

  // Logout clears the session cookie and invalidates the session.
  const logout = await handleLogout(new Request("https://www.sebut.id/api/auth/logout", { method: "POST", headers: { cookie: cookieA } }));
  assert.equal(logout.status, 200);
  const cleared = (logout.headers.getSetCookie?.() ?? [logout.headers.get("set-cookie") ?? ""]).join(";");
  assert.match(cleared, /petung_session=;/);
  assert.equal((await call(cookieA, "GET", "v1/access")).status, 401);
});
