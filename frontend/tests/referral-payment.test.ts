import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { POST as adminApprovePost } from "../src/app/api/admin/payments/[id]/approve/route";
import { POST as adminRejectPost } from "../src/app/api/admin/payments/[id]/reject/route";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { createAdminUser, ADMIN_COOKIE, login } from "../src/lib/server/admin/auth";
import { growthDatabase } from "../src/lib/server/growth/db";
import { attributeReferralForNewUser, cancelReferral, listReferralsAdmin } from "../src/lib/server/growth/referral";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-referral-payment-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/refpay.db`,
  GOOGLE_CLIENT_ID: "ref-client",
  GOOGLE_CLIENT_SECRET: "ref-secret",
  LOGIN_ACCESS_MODE: "open",
  ALLOWED_LOGIN_EMAILS: "",
});
delete process.env.ACCESS_ENFORCEMENT_ENABLED;
delete process.env.AUTH_COOKIE_DOMAIN;
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_USERNAME;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const tokens = { R: "r".repeat(48), F: "f".repeat(48), G: "g".repeat(48), H: "h".repeat(48) };
const cookies = Object.fromEntries(Object.entries(tokens).map(([key, token]) => [key, `petung_session=${token}`])) as Record<"R" | "F" | "G" | "H", string>;
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
let superCookie = "";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

async function callCookie(cookie: string, method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

async function submit(cookie: string) {
  const form = new FormData();
  form.append("proof", new File([Uint8Array.from(tinyPng).buffer], "bukti.png", { type: "image/png" }));
  form.append("senderName", "Pembeli Paket");
  const res = await POST(new Request("http://localhost/api/v1/payments", {
    method: "POST", headers: { cookie, origin: "http://localhost" }, body: form,
  }), { params: Promise.resolve({ path: ["v1", "payments"] }) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data: data as { id: string; code: string; status: string } };
}

async function adminPost(route: (request: Request, context: any) => Promise<Response>, id: string, body: unknown = {}) {
  const res = await route(new Request(`http://localhost/api/admin/payments/${id}`, {
    method: "POST", headers: { cookie: superCookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data: data as { referralReward?: { rewardDays: number } | null; error?: string; payment?: { status: string } } };
}

async function access(cookie: string) {
  const res = await callCookie(cookie, "GET", "v1/access");
  assert.equal(res.status, 200);
  return res.data as {
    access: { active: boolean; status: string; remainingDays: number; endsAt: string | null; source: string };
    referral: { pendingCount: number; rewardedCount: number; rewardDaysDefault: number; items: Array<{ id: string; status: string; rewardDays: number }> };
  };
}

before(async () => {
  const db = await ensureAuthTables();
  await growthDatabase();
  const now = new Date().toISOString();
  const people = [
    ["google:ref-r", "ref-r@test.local", "Referrer", "Warung Referrer", tokens.R],
    ["google:ref-f", "ref-f@test.local", "Teman F", "Warung Teman F", tokens.F],
    ["google:ref-g", "ref-g@test.local", "Teman G", "Warung Teman G", tokens.G],
    ["google:ref-h", "ref-h@test.local", "Teman H", "Warung Teman H", tokens.H],
  ] as const;
  await db.batch([
    ...people.map(([id, email, name]) => ({ sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,'',?,?)", args: [id, email, name, now, now] })),
    ...people.map(([id, , , , token]) => ({ sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [sha(token), id, Date.now() + 86_400_000, now] })),
  ], "write");
  await createAdminUser("super.admin", "password-admin-panjang-123", "super_admin", "Super Admin");
  const adminSession = await login("super.admin", "password-admin-panjang-123", "10.0.0.9");
  assert.ok(adminSession);
  superCookie = `${ADMIN_COOKIE}=${adminSession.token}`;
  for (const [key, name] of [["R", "Warung Referrer"], ["F", "Warung Teman F"], ["G", "Warung Teman G"], ["H", "Warung Teman H"]] as const) {
    const saved = await callCookie(cookies[key], "PUT", "v1/settings/profile", {
      name, openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true,
    });
    assert.equal(saved.status, 200);
  }
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("referrer earns default 28 days only when the invited friend's Paket 1 payment is approved once; rejected and cancelled pay nothing", async () => {
  const r0 = await callCookie(cookies.R, "GET", "v1/access");
  assert.equal(r0.status, 200);
  const rData = r0.data as { access: { active: boolean }; referral: { code: string; rewardDaysDefault: number; pendingCount: number } };
  assert.equal(rData.referral.rewardDaysDefault, 28);
  assert.equal(rData.referral.pendingCount, 0);
  const code = rData.referral.code;
  assert.ok(code.length > 0);

  // Signup attribution is recorded as pending; no free days for either side.
  assert.equal((await attributeReferralForNewUser("google:ref-f", code)).attributed, true);
  assert.equal((await access(cookies.R)).referral.pendingCount, 1);
  assert.equal((await access(cookies.R)).access.active, false);
  assert.equal((await access(cookies.F)).access.status, "none");

  // Voucher trial stays 7 days for the invited friend; referrer still gets nothing.
  const redeem = await callCookie(cookies.F, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(redeem.status, 200);
  assert.equal((redeem.data as { access: { remainingDays: number } }).access.remainingDays, 7);
  assert.equal((redeem.data as { referralReward?: unknown }).referralReward, undefined);
  const afterVoucher = await access(cookies.R);
  assert.equal(afterVoucher.access.active, false);
  assert.equal(afterVoucher.referral.pendingCount, 1);
  assert.equal(afterVoucher.referral.rewardedCount, 0);

  // First payment is rejected: no reward and no access for the invited friend from payments.
  const first = await submit(cookies.F);
  assert.equal(first.status, 201);
  const rejected = await adminPost(adminRejectPost, first.data.id, { reason: "Bukti tidak terbaca" });
  assert.equal(rejected.status, 200);
  assert.equal((await access(cookies.R)).access.active, false);
  assert.equal((await access(cookies.R)).referral.pendingCount, 1);
  assert.equal((await access(cookies.F)).access.remainingDays, 7, "voucher days only");

  // Next payment approved: friend gets Paket 1 (+30 days, 37 total), referrer gets default 28 days.
  const second = await submit(cookies.F);
  assert.equal(second.status, 201);
  const approved = await adminPost(adminApprovePost, second.data.id);
  assert.equal(approved.status, 200);
  assert.equal(approved.data.referralReward?.rewardDays, 28);
  const rAfter = await access(cookies.R);
  assert.equal(rAfter.access.active, true);
  assert.equal(rAfter.access.source, "referral_reward");
  assert.equal(rAfter.access.remainingDays, 28);
  assert.equal(rAfter.referral.pendingCount, 0);
  assert.equal(rAfter.referral.rewardedCount, 1);
  assert.equal(rAfter.referral.items[0].status, "rewarded");
  assert.equal(rAfter.referral.items[0].rewardDays, 28);
  const rEnds = Date.parse(rAfter.access.endsAt!);
  assert.equal((await access(cookies.F)).access.remainingDays, 37, "Paket 1 stays 30 days");

  // Friend renews while active: friend gets another 30, referrer is NOT rewarded again.
  const renewal = await submit(cookies.F);
  assert.equal(renewal.status, 201);
  const renewalApproved = await adminPost(adminApprovePost, renewal.data.id);
  assert.equal(renewalApproved.status, 200);
  assert.equal(renewalApproved.data.referralReward, null);
  const rAfterRenewal = await access(cookies.R);
  assert.equal(rAfterRenewal.access.remainingDays, 28);
  assert.equal(Date.parse(rAfterRenewal.access.endsAt!), rEnds);
  assert.equal(rAfterRenewal.referral.rewardedCount, 1);

  // Second friend G buys Paket 1 (without voucher); referrer's reward sums to 56 days (28 + 28).
  assert.equal((await attributeReferralForNewUser("google:ref-g", code)).attributed, true);
  const gBuy = await submit(cookies.G);
  assert.equal(gBuy.status, 201);
  const gApproved = await adminPost(adminApprovePost, gBuy.data.id);
  assert.equal(gApproved.status, 200);
  assert.equal(gApproved.data.referralReward?.rewardDays, 28);
  const rSum = await access(cookies.R);
  assert.equal(rSum.access.remainingDays, 56);
  assert.ok(Math.abs((Date.parse(rSum.access.endsAt!) - rEnds) - 28 * 86_400_000) < 2000);
  assert.equal((await access(cookies.G)).access.remainingDays, 30, "Paket 1 stays 30 days");

  // Third friend H: referral cancelled before approval -> no reward even after payment approval.
  assert.equal((await attributeReferralForNewUser("google:ref-h", code)).attributed, true);
  const rows = await listReferralsAdmin();
  const hReferral = rows.find((row) => row.status === "pending" && row.referredStoreName.includes("Teman H"));
  assert.ok(hReferral);
  const cancelled = await cancelReferral(hReferral.id, "super.admin", "uji pembatalan");
  assert.equal(cancelled.status, "cancelled");
  const hBuy = await submit(cookies.H);
  assert.equal(hBuy.status, 201);
  const hApproved = await adminPost(adminApprovePost, hBuy.data.id);
  assert.equal(hApproved.status, 200);
  assert.equal(hApproved.data.referralReward, null);
  const rFinal = await access(cookies.R);
  assert.equal(rFinal.access.remainingDays, 56, "cancelled referral gives no reward");
  assert.equal(rFinal.referral.rewardedCount, 2);

  assert.equal((await access(cookies.F)).referral.rewardedCount, 0, "invited friend does not earn referrer rewards for their own account");
});
