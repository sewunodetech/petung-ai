import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { growthDatabase } from "../src/lib/server/growth/db";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { ensureTenancy, ensureStoreForUser } from "../src/lib/server/tenancy";
import { saveProfile } from "../src/lib/server/profile";
import { createTransaction } from "../src/lib/server/store";
import * as voucher from "../src/lib/server/growth/voucher";
import * as referral from "../src/lib/server/growth/referral";
import * as access from "../src/lib/server/growth/access";
import * as users from "../src/lib/server/growth/users";
import * as support from "../src/lib/server/growth/support";
import * as payments from "../src/lib/server/growth/payments";
import { DAY_MS } from "../src/lib/server/growth/util";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-growth-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/growth.db` });
delete process.env.ACCESS_ENFORCEMENT_ENABLED;

type Ctx = { storeId: string; userId: string };
let counter = 0;

async function account(label: string, email = `${label.toLowerCase()}@warung.id`): Promise<{ ctx: Ctx; email: string }> {
  const userId = `google:${label}-${++counter}`;
  const db = await database();
  const now = new Date().toISOString();
  await db.execute({
    sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,?,?,?)",
    args: [userId, email, `Pemilik ${label}`, "", now, now],
  });
  const storeId = await ensureStoreForUser(userId);
  const ctx = { storeId, userId };
  await saveProfile(ctx, { name: `Toko ${label}`, openingTime: "07:00", closingTime: "21:00", whatsappNumber: "081234567890", onboardingComplete: true });
  return { ctx, email };
}

async function sell(ctx: Ctx) {
  return createTransaction(ctx, {
    type: "sale", at: new Date().toISOString(), source: "manual",
    items: [{ menuId: "nasi", name: "Nasi", qty: 1, price: 5000 }],
  });
}

const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

async function buyPackage(ctx: Ctx, senderName = "Pembeli") {
  const form = new FormData();
  const bytes = Uint8Array.from(tinyPng);
  form.append("proof", new File([bytes.buffer], "bukti.png", { type: "image/png" }));
  form.append("senderName", senderName);
  const request = new Request("http://localhost/api/v1/payments", { method: "POST", body: form });
  return payments.submitPayment(ctx, request);
}

before(async () => {
  await growthDatabase(); // migration first: accounts created later are NOT legacy-exempt
  await ensureAuthTables();
  await ensureTenancy();
  // Paket 1 submission in these tests requires an admin-ready environment (env password or DB admin).
  process.env.ADMIN_PASSWORD = "password-test-panjang-123";
});

after(async () => {
  delete process.env.ADMIN_PASSWORD;
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("SEBUT7HARI is stored in the database, ignores case/spaces, grants 7x24h and cannot be reused", async () => {
  const stored = await voucher.getVoucherByCode("  sebut 7hari ");
  assert.equal(stored?.code, "SEBUT7HARI");
  assert.equal(stored?.days, 7);
  assert.equal(stored?.active, true);

  const { ctx: a } = await account("A");
  const before = Date.now();
  const result = await voucher.redeemVoucher(a, "  sEbUt 7HaRi ");
  const after = Date.now();
  assert.equal(result.voucher.days, 7);
  const ends = Date.parse(result.grant.endsAt);
  assert.ok(ends >= before + 7 * DAY_MS && ends <= after + 7 * DAY_MS, "endsAt = redeem time + 7x24h");
  const state = await access.getAccessState(a);
  assert.equal(state.active, true);
  assert.equal(state.remainingDays, 7);

  await assert.rejects(voucher.redeemVoucher(a, "SEBUT7HARI"), /sudah pernah dipakai/i);
  const db = await growthDatabase();
  const rows = await db.execute({ sql: "SELECT count(*) n FROM voucher_redemptions WHERE store_id=?", args: [a.storeId] });
  assert.equal(Number(rows.rows[0].n), 1);
});

test("double-click / concurrent redeem requests grant only one voucher access", async () => {
  const { ctx } = await account("Concurrent");
  const outcomes = await Promise.allSettled([
    voucher.redeemVoucher(ctx, "SEBUT7HARI"),
    voucher.redeemVoucher(ctx, "sebut7hari"),
    voucher.redeemVoucher(ctx, "SEBUT 7HARI"),
  ]);
  assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter((o) => o.status === "rejected").length, 2);
  const state = await access.getAccessState(ctx);
  assert.equal(state.active, true);
  assert.equal(state.remainingDays, 7, "must not stack to 21 days");
  const db = await growthDatabase();
  const rows = await db.execute({ sql: "SELECT count(*) n FROM voucher_redemptions WHERE store_id=?", args: [ctx.storeId] });
  assert.equal(Number(rows.rows[0].n), 1);
});

test("voucher codes validate inactive, date window, quota, and limit wrong attempts", async () => {
  const admin = "admin-test";
  const created = await voucher.createVoucher({ code: "promo tiga", days: 3, active: true, maxUses: 1, validFrom: "", validUntil: "" }, admin);
  assert.equal(created.code, "PROMOTIGA");

  const { ctx: u1 } = await account("Limit1");
  await voucher.updateVoucher(created.id, { active: false }, admin);
  await assert.rejects(voucher.redeemVoucher(u1, "PROMOTIGA"), /tidak aktif/i);
  await voucher.updateVoucher(created.id, { active: true, validUntil: "2020-01-01" }, admin);
  await assert.rejects(voucher.redeemVoucher(u1, "PROMOTIGA"), /kedaluwarsa/i);
  await voucher.updateVoucher(created.id, { validUntil: "", validFrom: "2099-01-01" }, admin);
  await assert.rejects(voucher.redeemVoucher(u1, "PROMOTIGA"), /belum berlaku/i);
  await voucher.updateVoucher(created.id, { validFrom: "", validUntil: "", maxUses: 1 }, admin);
  // Attempts above may have hit the per-account limiter; use fresh accounts for the success/quota checks.
  const { ctx: ok } = await account("LimitOk");
  const redeemed = await voucher.redeemVoucher(ok, "promotiga");
  assert.equal(redeemed.access.remainingDays, 3);
  const { ctx: quota } = await account("LimitQuota");
  await assert.rejects(voucher.redeemVoucher(quota, "PROMOTIGA"), /kuota/i);

  const { ctx: throttle } = await account("Throttle");
  for (let i = 0; i < 5; i++) await assert.rejects(voucher.redeemVoucher(throttle, "TIDAKADA"), /tidak ditemukan/i);
  await assert.rejects(voucher.redeemVoucher(throttle, "TIDAKADA"), (err: { status?: number; message?: string }) => err.status === 429 && /terlalu banyak/i.test(String(err.message)));

  const missing = await voucher.listVouchers();
  assert.ok(missing.some((v) => v.code === "SEBUT7HARI"));
  // Admin list contains masked personal data only.
  const redemptions = await voucher.listVoucherRedemptions(created.id);
  assert.equal(redemptions.length, 1);
  assert.equal(redemptions[0].storeName, "Toko LimitOk");
  assert.match(redemptions[0].emailMasked, /\*\*\*@warung\.id$/);
  assert.equal(redemptions[0].phoneMasked, "0812****90");
  assert.equal(redemptions[0].remainingDays, 3);
  assert.equal(redemptions[0].status, "active");
});

test("referral: default reward 28 days after first approved Paket 1 purchase; admin setting 14/28/30 affects only new rewards", async () => {
  // Fresh migration seeds active value 28; admin options are 14, 28, 30.
  const initialSummary = await referral.getReferralSummary(await account("RefInit").then(({ ctx }) => ctx));
  assert.equal(initialSummary.rewardDaysDefault, 28);
  assert.deepEqual(initialSummary.rewardOptions, [14, 28, 30]);
  await assert.rejects(referral.setReferralRewardDays(20), /14, 28, atau 30/);
  const { ctx: referrer } = await account("RefA");
  const profile = await referral.ensureReferralProfile(referrer);
  assert.match(profile.code, /^[A-Z2-9]{8}$/);
  assert.equal(profile.path, `/r/${profile.code}`);

  // Self referral is rejected.
  const self = await referral.attributeReferralForNewUser(referrer.userId, profile.code);
  assert.equal(self.attributed, false);

  const { ctx: invited } = await account("RefB");
  const attributed = await referral.attributeReferralForNewUser(invited.userId, profile.code.toLowerCase());
  assert.equal(attributed.attributed, true);
  assert.equal(attributed.inviteDays, 0);
  assert.equal((await access.getAccessState(invited)).status, "none");
  // Duplicate attribution is ignored.
  assert.equal((await referral.attributeReferralForNewUser(invited.userId, profile.code)).attributed, false);

  let summary = await referral.getReferralSummary(referrer);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.items[0].status, "pending");
  assert.equal(summary.rewardDaysDefault, 28);
  assert.equal(summary.inviteDays, 0);
  assert.equal((await access.getAccessState(referrer)).active, false, "empty invited account must not reward referrer");

  // Voucher SEBUT7HARI gives the invited account 7 days only; Paket 1 stays 30 days; it must NOT reward the referrer.
  const redeemed = await voucher.redeemVoucher(invited, "SEBUT7HARI");
  assert.equal(redeemed.access.remainingDays, 7);
  assert.equal((await access.getAccessState(referrer)).active, false, "voucher redeem must not reward referrer");
  summary = await referral.getReferralSummary(referrer);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.items[0].status, "pending");
  await assert.rejects(voucher.redeemVoucher(invited, "SEBUT7HARI"), /sudah pernah dipakai/i);

  // A rejected first payment does not reward the referrer and does not activate the invited account.
  const first = await buyPackage(invited, "Teman RefB");
  const rejected = await payments.rejectPayment(first.id, "Bukti tidak jelas", "super.admin");
  assert.equal(rejected.status, "rejected");
  assert.equal((await access.getAccessState(referrer)).active, false, "rejected payment must not reward");
  assert.equal((await referral.getReferralSummary(referrer)).items[0].status, "pending");
  assert.equal((await access.getAccessState(invited)).remainingDays, 7, "voucher days only until payment approved");

  // First approved Paket 1 purchase: invited gets +30 days (7 + 30 = 37), referrer gets default 28 days.
  const second = await buyPackage(invited, "Teman RefB");
  const approved = await payments.approvePayment(second.id, "super.admin");
  assert.equal(approved.payment.status, "approved");
  assert.equal(approved.payment.days, 30, "Paket 1 remains 30 days");
  assert.equal(approved.referralReward?.rewardDays, 28);
  assert.equal((await access.getAccessState(invited)).remainingDays, 37);
  summary = await referral.getReferralSummary(referrer);
  assert.equal(summary.pendingCount, 0);
  assert.equal(summary.rewardedCount, 1);
  assert.equal(summary.items[0].status, "rewarded");
  assert.equal(summary.items[0].rewardDays, 28);
  const after28 = await access.getAccessState(referrer);
  assert.equal(after28.active, true);
  assert.equal(after28.source, "referral_reward");
  assert.equal(after28.remainingDays, 28);
  const endsAfter28 = Date.parse(after28.endsAt!);

  // Renewal (another approved purchase by the same friend) never double-rewards.
  const renewal = await buyPackage(invited, "Teman RefB");
  const renewalApproved = await payments.approvePayment(renewal.id, "super.admin");
  assert.equal(renewalApproved.referralReward, null);
  assert.equal((await access.getAccessState(referrer)).remainingDays, 28);
  assert.equal((await referral.getReferralSummary(referrer)).rewardedCount, 1);
  assert.equal(Date.parse((await access.getAccessState(referrer)).endsAt!), endsAfter28);

  // Admin changes setting to 30: the existing 28-day reward stays unchanged; only a new friend gets 30.
  assert.equal(await referral.setReferralRewardDays(30), 30);
  assert.equal((await referral.getReferralSummary(referrer)).rewardDaysDefault, 30);
  assert.equal((await referral.getReferralSummary(referrer)).items[0].rewardDays, 28, "granted reward snapshot unchanged");
  assert.equal((await access.getAccessState(referrer)).remainingDays, 28);
  assert.equal(Date.parse((await access.getAccessState(referrer)).endsAt!), endsAfter28);

  const { ctx: invited2 } = await account("RefC");
  assert.equal((await referral.attributeReferralForNewUser(invited2.userId, profile.code)).inviteDays, 0);
  await voucher.redeemVoucher(invited2, "SEBUT7HARI");
  assert.equal((await access.getAccessState(referrer)).remainingDays, 28, "still pending before approved purchase");
  const buy2 = await buyPackage(invited2, "Teman RefC");
  const approved2 = await payments.approvePayment(buy2.id, "super.admin");
  assert.equal(approved2.payment.days, 30, "Paket 1 remains 30 days");
  assert.equal(approved2.referralReward?.rewardDays, 30);
  const after30 = await access.getAccessState(referrer);
  assert.equal(after30.remainingDays, 58, "28 existing + 30 new");
  assert.ok(Math.abs((Date.parse(after30.endsAt!) - endsAfter28) - 30 * DAY_MS) < 2000);

  // Admin changes setting to 14: next new friend gets 14; earlier rewards remain 28 and 30.
  assert.equal(await referral.setReferralRewardDays(14), 14);
  const { ctx: invited3 } = await account("RefD");
  await referral.attributeReferralForNewUser(invited3.userId, profile.code);
  await voucher.redeemVoucher(invited3, "SEBUT7HARI");
  const buy3 = await buyPackage(invited3, "Teman RefD");
  const approved3 = await payments.approvePayment(buy3.id, "super.admin");
  assert.equal(approved3.payment.days, 30, "Paket 1 remains 30 days");
  assert.equal(approved3.referralReward?.rewardDays, 14);
  assert.equal((await access.getAccessState(referrer)).remainingDays, 72, "28 + 30 + 14");
  const rows = await referral.listReferralsAdmin();
  const mine = rows.filter((r) => r.referrerStoreId === referrer.storeId);
  assert.deepEqual(mine.map((r) => r.rewardDays).sort((a, b) => a - b), [14, 28, 30]);
  assert.equal((await referral.setReferralRewardDays(28)), 28);
});

test("cancel referral with reason: pending cancellation pays no reward later; cancelling a rewarded referral subtracts its 28 days while invited access stays", async () => {
  assert.equal(await referral.setReferralRewardDays(28), 28);
  const { ctx: referrer } = await account("CancelRef");
  const profile = await referral.ensureReferralProfile(referrer);
  const { ctx: invited } = await account("CancelInvited");
  await referral.attributeReferralForNewUser(invited.userId, profile.code);
  await voucher.redeemVoucher(invited, "SEBUT7HARI");
  assert.equal((await access.getAccessState(referrer)).active, false);
  const buy = await buyPackage(invited, "Teman Cancel");
  const approved = await payments.approvePayment(buy.id, "super.admin");
  assert.equal(approved.referralReward?.rewardDays, 28);
  assert.equal((await access.getAccessState(referrer)).remainingDays, 28);
  assert.equal((await access.getAccessState(invited)).remainingDays, 37);
  const row = (await referral.listReferralsAdmin()).find((r) => r.referrerStoreId === referrer.storeId)!;
  await assert.rejects(referral.cancelReferral(row.id, "admin", "x"), /minimal 3/i);

  const cancelled = await referral.cancelReferral(row.id, "admin", "transaksi mencurigakan");
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.cancelReason, "transaksi mencurigakan");
  assert.equal((await access.getAccessState(referrer)).active, false, "28-day reward removed");
  assert.equal((await access.getAccessState(invited)).remainingDays, 37, "invited account's paid + voucher access stays active");
  await assert.rejects(referral.cancelReferral(row.id, "admin", "lagi"), /sudah dibatalkan/i);

  // Pending referral cancelled before approval: later approved purchase must not reward the referrer.
  const { ctx: invited2 } = await account("CancelInvited2");
  await referral.attributeReferralForNewUser(invited2.userId, profile.code);
  const pendingRow = (await referral.listReferralsAdmin()).find((r) => r.referredStoreId === invited2.storeId)!;
  assert.equal(pendingRow.status, "pending");
  await referral.cancelReferral(pendingRow.id, "admin", "akun palsu");
  await voucher.redeemVoucher(invited2, "SEBUT7HARI");
  const buy2 = await buyPackage(invited2, "Teman Cancel2");
  const approved2 = await payments.approvePayment(buy2.id, "super.admin");
  assert.equal(approved2.referralReward, null);
  assert.equal((await access.getAccessState(referrer)).active, false, "cancelled pending referral must not reward");
  assert.equal((await access.getAccessState(invited2)).remainingDays, 37, "invited paid + voucher access still works");
});

test("admin extend/revoke access and masked user list; access gating is always enforced", async () => {
  const { ctx, email } = await account("AccessUser", "rahasia.user@warung.id");
  const admin = "super-test";
  // New account after migration has no access yet.
  assert.equal((await access.getAccessState(ctx)).active, false);
  assert.equal((await access.getAccessState(ctx)).status, "none");
  assert.equal((await access.assertAccessAllowed(ctx, "read")).status, "none", "read APIs may return the account's own empty data");
  await assert.rejects(access.assertAccessAllowed(ctx, "write"), (err: { status?: number; message?: string }) => err.status === 403 && /Masukkan kode voucher/i.test(String(err.message)));
  await assert.rejects(access.assertVoiceAllowed(ctx), (err: { status?: number; message?: string }) => err.status === 403 && /Masukkan kode voucher/i.test(String(err.message)));

  const extended = await users.extendAccountAccess(ctx.userId, 5, "kompensasi gangguan", admin);
  assert.equal(extended.access.active, true);
  assert.equal(extended.access.remainingDays, 5);
  const extendedAgain = await users.extendAccountAccess(ctx.userId, 2, "bonus", admin);
  assert.equal(extendedAgain.access.remainingDays, 7, "extensions sum");
  await access.assertVoiceAllowed(ctx);
  await users.revokeAccountAccess(ctx.userId, "penyalahgunaan", admin);
  const revoked = await access.getAccessState(ctx);
  assert.equal(revoked.active, false);
  assert.equal(revoked.revokeReason, "penyalahgunaan");
  await assert.rejects(users.extendAccountAccess(ctx.userId, 0, "x", admin), /1–365/i);
  await assert.rejects(users.revokeAccountAccess(ctx.userId, "", admin), /minimal 3/i);

  // Admin list/search uses masked email/phone only.
  const list = await users.listAccountsAdmin("rahasia.user");
  assert.equal(list.length, 1);
  assert.equal(list[0].emailMasked, "ra***@warung.id");
  assert.equal(list[0].phoneMasked, "0812****90");
  assert.ok(!JSON.stringify(list).includes(email));
  assert.ok(!JSON.stringify(list).includes("081234567890"));

  // Expired accounts keep read-only history; writes/new recordings are locked. Env var cannot disable this.
  await access.assertAccessAllowed(ctx, "read");
  await assert.rejects(access.assertAccessAllowed(ctx, "write"), (err: { status?: number; message?: string }) => err.status === 403 && /Masa gratis sudah habis/i.test(String(err.message)));
  process.env.ACCESS_ENFORCEMENT_ENABLED = "0";
  try {
    assert.equal(access.isEnforcementEnabled(), true);
    assert.equal((await access.getAccessState(ctx)).enforcementEnabled, true);
    await assert.rejects(access.assertVoiceAllowed(ctx), (err: { status?: number; message?: string }) => err.status === 403 && /Masa gratis sudah habis/i.test(String(err.message)));
    await users.extendAccountAccess(ctx.userId, 1, "aktif lagi", admin);
    await access.assertVoiceAllowed(ctx);
  } finally {
    delete process.env.ACCESS_ENFORCEMENT_ENABLED;
  }
  assert.equal(access.isEnforcementEnabled(), true);
});

test("support tickets: user sends, admin sees masked identity, replies and changes status", async () => {
  const { ctx, email } = await account("SupportUser", "support.user@warung.id");
  await assert.rejects(support.createSupportTicket(ctx, { subject: "x", message: "abc" }), /5–2000/i);
  const ticket = await support.createSupportTicket(ctx, { subject: "Tidak bisa simpan", message: "Muncul pesan gagal saat simpan transaksi." });
  assert.equal(ticket.status, "new");
  let mine = await support.listSupportTicketsForUser(ctx);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].messages[0].body, "Muncul pesan gagal saat simpan transaksi.");

  let adminList = await support.listSupportTicketsAdmin();
  assert.equal(adminList.length, 1);
  assert.equal(adminList[0].storeName, "Toko SupportUser");
  assert.equal(adminList[0].emailMasked, "su***@warung.id");
  assert.ok(!JSON.stringify(adminList).includes(email));
  assert.ok(!JSON.stringify(adminList).includes("081234567890"));

  await support.replySupportTicketAsAdmin(ticket.id, "adm_1", "Kami cek, coba ulangi ya.");
  mine = await support.listSupportTicketsForUser(ctx);
  assert.equal(mine[0].status, "in_progress");
  assert.equal(mine[0].messages.at(-1)?.sender, "admin");
  await support.setSupportTicketStatus(ticket.id, "done");
  assert.equal((await support.listSupportTicketsForUser(ctx))[0].status, "done");
  await assert.rejects(support.setSupportTicketStatus(ticket.id, "nope"), /tidak valid/i);
  // User reply reopens a done ticket.
  const reopened = await support.replySupportTicketAsUser(ctx, ticket.id, "Masih gagal setelah dicoba lagi.");
  assert.equal(reopened.status, "new");
  adminList = await support.listSupportTicketsAdmin({ status: "done" });
  assert.equal(adminList.length, 0);
});
