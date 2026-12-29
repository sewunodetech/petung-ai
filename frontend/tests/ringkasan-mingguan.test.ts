import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  computeWeeklySummary,
  formatWeeklySummary,
  median,
  wibDayKey,
  writeSummaryFile,
  type RawWeeklyData,
  type WeeklyGrantRow,
  type WeeklyPaymentRow,
  type WeeklyProfileRow,
  type WeeklyStoreRow,
  type WeeklyTransactionRow,
  type WeeklyUserRow,
} from "../scripts/ringkasan-mingguan-lib";

const wib = (local: string) => new Date(`${local}+07:00`).toISOString();
const NOW_MS = Date.parse(wib("2026-12-29T13:00:00"));

function emptyData(over: Partial<RawWeeklyData> = {}): RawWeeklyData {
  return {
    users: [], stores: [], profiles: [], transactions: [], payments: [], grants: [],
    adminCount: 1, adminDisabledCount: 0, demoAccounts: 0, demoPayments: 0,
    ...over,
  };
}
const user = (id: string, createdAt: string): WeeklyUserRow => ({ id, createdAt });
const store = (id: string, userId: string, isDemo = false): WeeklyStoreRow => ({ id, userId, isDemo });
const profile = (storeId: string, onboardingComplete: boolean): WeeklyProfileRow => ({ storeId, onboardingComplete });
const sale = (storeId: string, atUtc: string, over: Partial<WeeklyTransactionRow> = {}): WeeklyTransactionRow => ({
  storeId, atUtc, type: "sale", isDemo: false, reviewStatus: "confirmed", ...over,
});
const payment = (storeId: string, amount: number, status: string, reviewedAt: string): WeeklyPaymentRow => ({ storeId, amount, status, reviewedAt });
const grant = (storeId: string, kind: string, status: string, createdAt: string): WeeklyGrantRow => ({ storeId, kind, status, createdAt });

function assertCleanText(text: string) {
  assert.ok(!text.includes("\u2014"), "tidak ada em dash");
  assert.ok(!text.includes("\u2013"), "tidak ada en dash");
  assert.ok(!text.includes("NaN"), "tidak ada NaN");
  assert.ok(!text.includes("undefined"), "tidak ada undefined");
}

test("median menghitung nilai ganjil, genap, dan kosong", () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 3, 5, 7]), 4);
});

test("kasus nol pengguna: semua hitungan nol, median kosong, format tanpa dash panjang", () => {
  const summary = computeWeeklySummary(emptyData(), NOW_MS);
  for (const bucket of [summary.current, summary.previous, summary.total]) {
    assert.equal(bucket.newUsers, 0);
    assert.equal(bucket.firstSaleUsers, 0);
    assert.equal(bucket.medianDaysToFirstSale, null);
    assert.equal(bucket.day7Eligible, 0);
    assert.equal(bucket.day7Retained, 0);
    assert.equal(bucket.activeUsers, 0);
    assert.equal(bucket.approvedPayments, 0);
    assert.equal(bucket.approvedAmount, 0);
    assert.deepEqual(bucket.funnel, { registered: 0, onboarded: 0, firstSale: 0, day7Retained: 0, day7Eligible: 0, paid: 0 });
    assert.deepEqual(bucket.grants, { voucher: 0, referral: 0, admin: 0 });
  }
  const text = formatWeeklySummary(summary);
  assert.match(text, /1\. Pengguna baru daftar/);
  assert.match(text, /7 hari terakhir: 0/);
  assert.match(text, /Total: 0/);
  assert.match(text, /median: belum ada/);
  assert.match(text, /belum ada yang lewat 7 hari/);
  assertCleanText(text);
});

test("jendela WIB, kohort pendaftaran, penjualan pertama setelah daftar, median, dan pengecualian", () => {
  const users: WeeklyUserRow[] = [
    user("user-rahasia-sebelum", wib("2026-12-22T23:59:59")),
    user("user-rahasia-1", wib("2026-12-23T00:00:00")),
    user("user-rahasia-2", wib("2026-12-24T10:00:00")),
    user("user-rahasia-3", wib("2026-12-25T10:00:00")),
    user("user-rahasia-4", wib("2026-12-26T10:00:00")),
    user("user-demo", wib("2026-12-27T10:00:00")),
    user("user-tes", wib("2026-12-28T10:00:00")),
    user("user-admin", wib("2026-12-28T11:00:00")),
  ];
  const stores: WeeklyStoreRow[] = [
    store("store-rahasia-0", "user-rahasia-sebelum"),
    store("store-rahasia-1", "user-rahasia-1"),
    store("store-rahasia-2", "user-rahasia-2"),
    store("store-rahasia-3", "user-rahasia-3"),
    store("store-rahasia-4", "user-rahasia-4"),
    store("store-demo", "user-demo", true),
    store("store-tes", "user-tes"),
    store("store-admin", "user-admin"),
  ];
  const profiles: WeeklyProfileRow[] = [
    profile("store-rahasia-1", true),
    profile("store-rahasia-2", false),
    profile("store-rahasia-3", true),
  ];
  const transactions: WeeklyTransactionRow[] = [
    // user 1: penjualan pertama tepat 1 hari setelah daftar, lalu ada penjualan lagi.
    sale("store-rahasia-1", wib("2026-12-24T00:00:00")),
    sale("store-rahasia-1", wib("2026-12-28T10:00:00")),
    // user 2: penjualan pertama 3 hari setelah daftar.
    sale("store-rahasia-2", wib("2026-12-27T10:00:00")),
    // user 4: penjualan sebelum daftar, lalu transaksi pending, discarded, dan bukan penjualan.
    sale("store-rahasia-4", wib("2026-12-20T10:00:00")),
    sale("store-rahasia-4", wib("2026-12-27T10:00:00"), { reviewStatus: "pending" }),
    sale("store-rahasia-4", wib("2026-12-27T10:30:00"), { reviewStatus: "discarded" }),
    sale("store-rahasia-4", wib("2026-12-27T11:00:00"), { type: "operasional" }),
    sale("store-rahasia-4", wib("2026-12-27T12:00:00"), { isDemo: true }),
    // demo store, akun tes, dan akun admin tidak dihitung.
    sale("store-demo", wib("2026-12-28T10:00:00")),
    sale("store-tes", wib("2026-12-28T10:00:00")),
    sale("store-admin", wib("2026-12-28T10:00:00")),
  ];
  const raw = emptyData({
    users, stores, profiles, transactions,
    adminCount: 2, adminDisabledCount: 1,
  });
  const summary = computeWeeklySummary(raw, NOW_MS, {
    adminCustomerIds: ["user-admin"],
    testUserIds: ["user-tes"],
  });

  // Batas WIB: 22 Des 23:59:59 masuk jendela sebelumnya, 23 Des 00:00:00 masuk jendela terakhir.
  assert.equal(summary.previous.newUsers, 1);
  assert.equal(summary.current.newUsers, 4);
  assert.equal(summary.total.newUsers, 5);

  // Hanya penjualan nyata setelah daftar yang dihitung sebagai penjualan pertama.
  assert.equal(summary.current.firstSaleUsers, 2);
  assert.equal(summary.current.medianDaysToFirstSale, 2);
  assert.equal(summary.current.preSignupSaleUsers, 1);
  assert.equal(summary.total.firstSaleUsers, 2);
  assert.equal(summary.total.medianDaysToFirstSale, 2);
  assert.deepEqual(summary.current.funnel, {
    registered: 4, onboarded: 2, firstSale: 2, day7Retained: 0, day7Eligible: 0, paid: 0,
  });

  assert.equal(summary.quality.demoStores, 1);
  assert.equal(summary.quality.demoUsers, 1);
  assert.equal(summary.quality.demoTransactionsFlag, 1);
  assert.equal(summary.quality.demoStoreTransactions, 1);
  assert.equal(summary.quality.excludedAdminUsers, 1);
  assert.equal(summary.quality.excludedTestUsers, 1);
  assert.equal(summary.quality.invalidTransactions, 2);
  assert.equal(summary.quality.nonSaleTransactions, 1);
  assert.equal(summary.quality.excludedOwnerTransactions, 2);
  assert.equal(summary.adminCount, 2);
  assert.equal(summary.adminDisabledCount, 1);

  const text = formatWeeklySummary(summary);
  assert.match(text, /Catatan: penjualan bertanggal sebelum daftar/);
  assert.match(text, /2 akun di tabel admin_users \(1 nonaktif\)/);
  assert.match(text, /1 akun pengguna dikecualikan lewat env RINGKASAN_TEST_USER_IDS/);
  assertCleanText(text);
  for (const id of ["user-rahasia", "store-rahasia", "user-tes", "user-admin", "store-demo"]) {
    assert.ok(!text.includes(id), `output tidak memuat ID ${id}`);
  }
});

test("aktif hari ke 7 memakai syarat umur daftar dan pengguna aktif mingguan dihitung per periode", () => {
  const users: WeeklyUserRow[] = [
    user("A", wib("2026-12-16T10:00:00")), // hari ke 7 tepat 23 Des 10:00 WIB
    user("B", wib("2026-12-17T10:00:00")),
    user("C", wib("2026-12-22T23:00:00")), // belum lewat 7 hari saat laporan
    user("D", wib("2026-12-24T10:00:00")),
    user("E", wib("2026-12-23T08:00:00")),
  ];
  const stores: WeeklyStoreRow[] = users.map((u) => store(`s${u.id}`, u.id));
  const transactions: WeeklyTransactionRow[] = [
    sale("sA", wib("2026-12-22T10:00:00")), // hari ke 6
    sale("sA", wib("2026-12-23T10:00:00")), // hari ke 7 atau sesudahnya
    sale("sB", wib("2026-12-22T10:00:00")), // hanya hari ke 5
    sale("sC", wib("2026-12-23T10:00:00")),
    sale("sD", wib("2026-12-25T10:00:00")),
    sale("sD", wib("2026-12-25T11:00:00"), { type: "belanja_modal" }),
    sale("sD", wib("2026-12-25T12:00:00"), { isDemo: true }),
  ];
  const summary = computeWeeklySummary(emptyData({ users, stores, transactions }), NOW_MS);

  assert.equal(summary.current.newUsers, 2); // D dan E
  assert.equal(summary.previous.newUsers, 3); // A, B, C
  assert.equal(summary.current.activeUsers, 3); // A, C, D
  assert.equal(summary.previous.activeUsers, 2); // A, B
  assert.equal(summary.total.activeUsers, 4); // A, B, C, D

  assert.equal(summary.current.day7Eligible, 0);
  assert.equal(summary.current.day7Retained, 0);
  assert.equal(summary.previous.day7Eligible, 2); // A dan B
  assert.equal(summary.previous.day7Retained, 1); // A
  assert.equal(summary.total.day7Eligible, 2);
  assert.equal(summary.total.day7Retained, 1);
  assert.equal(summary.previous.funnel.day7Retained, 1);
  assert.equal(summary.previous.funnel.day7Eligible, 2);

  const text = formatWeeklySummary(summary);
  assert.match(text, /7 hari sebelumnya: 1 dari 2 pengguna memenuhi syarat \(50%\)/);
  assert.match(text, /Total: 1 dari 2 pengguna memenuhi syarat \(50%\)/);
  assertCleanText(text);
});

test("pembayaran disetujui dipisahkan dari voucher, referral, perpanjangan admin, dan data demo", () => {
  const users: WeeklyUserRow[] = [
    user("u1", wib("2026-12-28T10:00:00")),
    user("u2", wib("2026-12-18T10:00:00")),
    user("uDemo", wib("2026-12-27T10:00:00")),
  ];
  const stores: WeeklyStoreRow[] = [
    store("s1", "u1"), store("s2", "u2"), store("sDemo", "uDemo", true),
  ];
  const profiles: WeeklyProfileRow[] = [profile("s1", true), profile("s2", true)];
  const payments: WeeklyPaymentRow[] = [
    payment("s1", 100000, "approved", wib("2026-12-28T12:00:00")),
    payment("s1", 50000, "approved", ""), // tanggal setuju belum terekam
    payment("s2", 150000, "approved", wib("2026-12-19T10:00:00")),
    payment("s1", 75000, "pending", ""),
    payment("s2", 25000, "rejected", wib("2026-12-27T10:00:00")),
    payment("sDemo", 999999, "approved", wib("2026-12-28T12:00:00")),
  ];
  const grants: WeeklyGrantRow[] = [
    grant("s1", "voucher", "active", wib("2026-12-23T01:00:00")),
    grant("s2", "referral_reward", "active", wib("2026-12-18T10:00:00")),
    grant("s1", "referral_invite", "active", wib("2026-12-28T10:00:00")),
    grant("s1", "admin_extend", "active", wib("2026-12-28T11:00:00")),
    grant("s1", "voucher", "cancelled", wib("2026-12-28T11:30:00")),
    grant("s1", "payment", "active", wib("2026-12-28T12:00:00")),
    grant("sDemo", "voucher", "active", wib("2026-12-28T12:00:00")),
  ];
  const summary = computeWeeklySummary(emptyData({ users, stores, profiles, payments, grants }), NOW_MS);

  assert.equal(summary.current.approvedPayments, 1);
  assert.equal(summary.current.approvedAmount, 100000);
  assert.equal(summary.previous.approvedPayments, 1);
  assert.equal(summary.previous.approvedAmount, 150000);
  assert.equal(summary.total.approvedPayments, 3);
  assert.equal(summary.total.approvedAmount, 300000);
  assert.equal(summary.quality.approvedUnknownDateCount, 1);
  assert.equal(summary.quality.approvedUnknownDateAmount, 50000);
  assert.equal(summary.quality.pendingPayments, 1);
  assert.equal(summary.quality.rejectedPayments, 1);
  assert.equal(summary.quality.excludedApprovedPayments, 1);
  assert.equal(summary.quality.demoApprovedPayments, 1);

  // Funnel bayar menghitung pengguna kohort yang punya pembayaran disetujui.
  assert.equal(summary.current.funnel.paid, 1);
  assert.equal(summary.previous.funnel.paid, 1);
  assert.equal(summary.total.funnel.paid, 2);

  assert.deepEqual(summary.current.grants, { voucher: 1, referral: 1, admin: 1 });
  assert.deepEqual(summary.previous.grants, { voucher: 0, referral: 1, admin: 0 });
  assert.deepEqual(summary.total.grants, { voucher: 1, referral: 2, admin: 1 });

  const text = formatWeeklySummary(summary);
  assert.match(text, /Total: 3 pembayaran; total Rp300\.000/);
  assert.match(text, /Catatan: 1 pembayaran disetujui \(Rp50\.000\) belum punya tanggal disetujui/);
  assert.match(text, /Voucher: total 1 \(7 hari terakhir: 1; sebelumnya: 0\)/);
  assert.match(text, /Referral: total 2 \(7 hari terakhir: 1; sebelumnya: 1\)/);
  assertCleanText(text);
});

test("tabel yang belum tersedia ditulis belum terekam, bukan ditebak", () => {
  const summary = computeWeeklySummary({
    users: [user("u1", wib("2026-12-28T10:00:00"))],
    stores: null,
    profiles: null,
    transactions: null,
    payments: null,
    grants: null,
    adminCount: null,
    adminDisabledCount: null,
    demoAccounts: null,
    demoPayments: null,
  }, NOW_MS);
  assert.equal(summary.recorded.stores, false);
  assert.equal(summary.recorded.transactions, false);
  assert.ok(summary.quality.missingTables.includes("transactions"));
  assert.ok(summary.quality.missingTables.includes("payment_submissions"));
  assert.ok(summary.quality.missingTables.includes("access_grants"));

  const text = formatWeeklySummary(summary);
  assert.match(text, /belum terekam \(tabel stores, transactions belum tersedia\)/);
  assert.match(text, /belum terekam \(tabel payment_submissions belum tersedia\)/);
  assert.match(text, /belum terekam \(tabel access_grants belum tersedia\)/);
  assert.match(text, /Akun admin: belum terekam/);
  assert.match(text, /penanda akun tes di database belum terekam/);
  assertCleanText(text);
});

test("berkas ringkasan ditulis ke folder tujuan dengan nama tanggal WIB", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sebut-ringkasan-"));
  try {
    const summary = computeWeeklySummary(emptyData(), NOW_MS);
    const text = formatWeeklySummary(summary);
    const file = writeSummaryFile(text, NOW_MS, dir);
    assert.equal(path.basename(file), `${wibDayKey(NOW_MS)}.txt`);
    assert.equal(readFileSync(file, "utf8"), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
