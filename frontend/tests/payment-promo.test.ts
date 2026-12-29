import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { growthDatabase } from "../src/lib/server/growth/db";
import {
  approvePayment,
  getUserPayments,
  getPublicPaymentPromoState,
  listAdminPayments,
  rejectPayment,
  submitPayment,
} from "../src/lib/server/growth/payments";
import { storeIdForUser } from "../src/lib/server/ids";
import { FIRST_PAYMENT_PROMO } from "../src/lib/payment-promo";
import type { StoreContext } from "../src/lib/server/tenancy";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-payment-promo-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/promo.db`,
  ADMIN_PASSWORD: "password-admin-promo-123",
  ADMIN_USERNAME: "admin_promo",
});
delete process.env.ACCESS_ENFORCEMENT_ENABLED;
delete process.env.AUTH_COOKIE_DOMAIN;

const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
let counter = 0;

async function makeStore(label: string): Promise<StoreContext> {
  const userId = `google:promo-${label}-${++counter}`;
  const storeId = storeIdForUser(userId);
  const db = await database();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT OR IGNORE INTO stores(id,user_id,name,city,opening_time,closing_time,created_at)
          VALUES (?,?,?,?,?,?,?)`,
    args: [storeId, userId, `Warung ${label}`, "", "07:00", "21:00", now],
  });
  return { storeId, userId };
}

function paymentRequest(extra: Record<string, string> = {}): Request {
  const form = new FormData();
  form.append("proof", new File([Uint8Array.from(tinyPng).buffer], "bukti.png", { type: "image/png" }));
  form.append("senderName", "Pemilik Uji");
  for (const [key, value] of Object.entries(extra)) form.append(key, value);
  return new Request("http://localhost/api/v1/payments", { method: "POST", body: form });
}

async function submit(ctx: StoreContext, extra: Record<string, string> = {}) {
  return submitPayment(ctx, paymentRequest(extra));
}

before(async () => {
  await ensureAuthTables();
  await growthDatabase();
});

beforeEach(async () => {
  const db = await growthDatabase();
  await db.batch([
    "DELETE FROM payment_submissions",
    "DELETE FROM access_grants",
    "DELETE FROM store_access",
    { sql: "UPDATE payment_config SET name='Paket 1', price=100000, days=30 WHERE id='paket_1'", args: [] },
  ], "write");
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("slot ke-10 masih diskon, slot ke-11 kembali Rp100.000, harga dari browser diabaikan", async () => {
  const initial = await getPublicPaymentPromoState();
  assert.equal(initial.active, true);
  assert.equal(initial.price, 50000);
  assert.equal(initial.regularPrice, 100000);
  assert.equal(initial.label, "Diskon 50% untuk 10 bisnis tercepat");
  assert.equal(initial.note, "Bulan pertama. Selanjutnya Rp100.000 per bulan.");
  assert.deepEqual(Object.keys(initial).sort(), ["active", "discountedPrice", "label", "note", "price", "regularPrice"]);

  const contexts: StoreContext[] = [];
  for (let i = 0; i < 10; i++) contexts.push(await makeStore(`slot-${i}`));
  for (let i = 0; i < 9; i++) {
    const submitted = await submit(contexts[i], { amount: "1", price: "1" });
    assert.equal(submitted.amount, 50000, `slot ${i + 1} mendapat diskon`);
    assert.equal(submitted.days, 30);
    const afterEach = await getPublicPaymentPromoState();
    assert.equal(afterEach.active, true);
    assert.equal(afterEach.price, 50000);
  }

  const tenthView = await getUserPayments(contexts[9]);
  assert.equal(tenthView.promo?.active, true);
  assert.equal(tenthView.promo?.price, 50000);
  assert.ok(!("remaining" in (tenthView.promo ?? {})));
  assert.ok(!("used" in (tenthView.promo ?? {})));
  assert.ok(!("quota" in (tenthView.promo ?? {})));
  const tenth = await submit(contexts[9], { amount: "1", price: "1", total: "1" });
  assert.equal(tenth.amount, 50000, "slot ke-10 masih mendapat diskon");
  const afterTen = await getPublicPaymentPromoState();
  assert.equal(afterTen.active, false, "setelah kuota habis promo tidak aktif");
  assert.equal(afterTen.price, 100000);

  const eleventhCtx = await makeStore("slot-11");
  const eleventhView = await getUserPayments(eleventhCtx);
  assert.equal(eleventhView.promo?.active, false);
  assert.equal(eleventhView.promo?.price, 100000);
  const eleventh = await submit(eleventhCtx, { amount: "1", price: "1" });
  assert.equal(eleventh.amount, 100000, "slot ke-11 membayar harga normal");
  assert.equal(eleventh.days, 30);

  const admin = await listAdminPayments();
  assert.equal(admin.items.filter((item) => item.amount === 50000).length, 10);
  assert.equal(admin.items.filter((item) => item.amount === 100000).length, 1);
  const db = await growthDatabase();
  const rows = await db.execute("SELECT store_id, amount, promo_code FROM payment_submissions");
  assert.equal(rows.rows.filter((row) => String(row.promo_code) === FIRST_PAYMENT_PROMO.code).length, 10);
  assert.equal(rows.rows.find((row) => String(row.store_id) === eleventhCtx.storeId)?.promo_code, "");
});

test("dua pengiriman bersamaan pada sisa satu slot tidak melewati kuota 10", async () => {
  for (let i = 0; i < 9; i++) {
    const ctx = await makeStore(`concurrent-fill-${i}`);
    assert.equal((await submit(ctx)).amount, 50000);
  }
  const [ctxA, ctxB] = await Promise.all([makeStore("concurrent-a"), makeStore("concurrent-b")]);
  const results = await Promise.all([submit(ctxA), submit(ctxB)]);
  const amounts = results.map((item) => item.amount).sort((a, b) => a - b);
  assert.deepEqual(amounts, [50000, 100000], "satu mendapat slot terakhir, satunya harga normal");
  const state = await getPublicPaymentPromoState();
  assert.equal(state.active, false);
  assert.equal(state.price, 100000);
  const db = await growthDatabase();
  const discounted = await db.execute({ sql: "SELECT count(DISTINCT store_id) AS n FROM payment_submissions WHERE promo_code<>'' AND status IN ('pending','approved')", args: [] });
  assert.equal(Number(discounted.rows[0].n), 10, "jumlah bisnis diskon tidak lebih dari 10");
});

test("pembayaran ditolak mengembalikan slot dan bisa dipakai bisnis berikutnya", async () => {
  const contexts: StoreContext[] = [];
  const submissions = [];
  for (let i = 0; i < 10; i++) {
    const ctx = await makeStore(`reject-fill-${i}`);
    contexts.push(ctx);
    submissions.push(await submit(ctx));
  }
  assert.equal((await getPublicPaymentPromoState()).active, false);
  assert.equal((await getPublicPaymentPromoState()).price, 100000);
  const rejected = await rejectPayment(submissions[4].id, "Bukti tidak sesuai", "admin");
  assert.equal(rejected.status, "rejected");
  const afterReject = await getPublicPaymentPromoState();
  assert.equal(afterReject.active, true);
  assert.equal(afterReject.price, 50000);

  const replacement = await makeStore("reject-replacement");
  const replacementSubmission = await submit(replacement);
  assert.equal(replacementSubmission.amount, 50000, "slot yang dikembalikan dipakai bisnis baru");
  assert.equal((await getPublicPaymentPromoState()).active, false);

  // Bisnis yang ditolak juga belum pernah bayar, tetapi slot sudah habis: kembali harga normal.
  const retry = await submit(contexts[4]);
  assert.equal(retry.amount, 100000);
});

test("perpanjangan dan bisnis lama yang pernah bayar tidak mendapat diskon", async () => {
  const firstCtx = await makeStore("renewal");
  const first = await submit(firstCtx);
  assert.equal(first.amount, 50000);
  const approved = await approvePayment(first.id, "admin");
  assert.equal(approved.payment.status, "approved");
  assert.equal(approved.access.remainingDays, 30);
  const db = await growthDatabase();
  const usedAfterApproval = await db.execute({ sql: "SELECT count(*) AS n FROM payment_submissions WHERE promo_code<>'' AND status IN ('pending','approved')", args: [] });
  assert.equal(Number(usedAfterApproval.rows[0]?.n ?? 0), 1, "slot tetap terpakai setelah disetujui");

  const viewAfterPaid = await getUserPayments(firstCtx);
  assert.equal(viewAfterPaid.promo?.active, false, "yang sudah pernah bayar tidak dapat diskon");
  assert.equal(viewAfterPaid.promo?.price, 100000);
  const renewal = await submit(firstCtx, { amount: "50000", price: "50000" });
  assert.equal(renewal.amount, 100000, "perpanjangan kembali Rp100.000");
  const usedAfterRenewal = await db.execute({ sql: "SELECT count(*) AS n FROM payment_submissions WHERE promo_code<>'' AND status IN ('pending','approved')", args: [] });
  assert.equal(Number(usedAfterRenewal.rows[0]?.n ?? 0), 1, "perpanjangan tidak memakai slot promo");

  // Bisnis lama: sudah punya pembayaran approved sebelum promo (promo_code kosong).
  const legacyCtx = await makeStore("legacy");
  const legacySubmission = await submit(legacyCtx);
  await db.execute({
    sql: "UPDATE payment_submissions SET status='approved', promo_code='', reviewed_at=?, reviewed_by='admin' WHERE id=?",
    args: [new Date().toISOString(), legacySubmission.id],
  });
  const usedAfterLegacy = await db.execute({ sql: "SELECT count(*) AS n FROM payment_submissions WHERE promo_code<>'' AND status IN ('pending','approved')", args: [] });
  assert.equal(Number(usedAfterLegacy.rows[0]?.n ?? 0), 1, "pembayaran lama tidak memakai slot promo");
  const afterLegacy = await getPublicPaymentPromoState();
  assert.equal(afterLegacy.active, true);
  assert.equal(afterLegacy.price, 50000);
  const legacyView = await getUserPayments(legacyCtx);
  assert.equal(legacyView.promo?.active, false);
  const legacyNext = await submit(legacyCtx);
  assert.equal(legacyNext.amount, 100000, "bisnis lama yang pernah bayar membayar normal");
  const usedAfterLegacyRetry = await db.execute({ sql: "SELECT count(*) AS n FROM payment_submissions WHERE promo_code<>'' AND status IN ('pending','approved')", args: [] });
  assert.equal(Number(usedAfterLegacyRetry.rows[0]?.n ?? 0), 1);
});
