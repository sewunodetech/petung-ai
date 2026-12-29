import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-admin-metrics-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/metrics.db` });

import { growthDatabase } from "../src/lib/server/growth/db";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { migrateAdminMetricsV1, ADMIN_METRICS_V1 } from "../src/lib/server/migrations/admin-metrics-v1";
import {
  acquisitionReal,
  adminActionLabel,
  featureUsageReal,
  feedbackSummaryReal,
  funnelReal,
  isVisitAction,
  overviewReal,
  retentionReal,
  topProductsReal,
  wibDayKey,
  wibDayStartMs,
  wibWeekStartMs,
} from "../src/lib/server/admin/real-metrics";

const NOW = Date.parse("2026-12-28T15:00:00+07:00"); // Monday afternoon WIB
const FUTURE = Date.parse("2030-01-01T10:00:00+07:00");
const iso = (value: string) => new Date(value).toISOString();

async function addUser(id: string, email: string, createdAt: string, storeId: string, storeName: string, demo = false) {
  const db = await database();
  const created = iso(createdAt);
  await db.execute({
    sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,?,?,?)",
    args: [id, email, `Pemilik ${id}`, "", created, created],
  });
  await db.execute({
    sql: "INSERT INTO stores(id,user_id,name,city,created_at,is_demo) VALUES (?,?,?,?,?,?)",
    args: [storeId, id, storeName, "Bandung", created, demo ? 1 : 0],
  });
}

async function addProfile(storeId: string, userId: string, name: string, onboardingComplete: boolean) {
  const db = await database();
  await db.execute({
    sql: "INSERT INTO store_profiles(store_id,user_id,value,updated_at) VALUES (?,?,?,?)",
    args: [storeId, userId, JSON.stringify({ name, onboardingComplete }), iso("2026-12-28T00:00:00+07:00")],
  });
}

async function addMenu(storeId: string, userId: string, id: string, name: string, price: number, category: string, position: number) {
  const db = await database();
  await db.execute({
    sql: "INSERT INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position) VALUES (?,?,?,?,?,?,?,?)",
    args: [storeId, id, userId, name, price, category, "[]", position],
  });
}

async function addTx(row: {
  id: string; storeId: string; userId: string; at: string; type?: string; source: string;
  items: { menuId: string; name: string; qty: number; price: number }[]; review?: string;
}) {
  const db = await database();
  const total = row.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  await db.execute({
    sql: `INSERT INTO transactions(id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at,review_status,is_demo,store_id,user_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`,
    args: [
      row.id, row.type ?? "sale", row.at, iso(row.at), JSON.stringify(row.items), total, row.source,
      "", "", "", iso(row.at), row.review ?? "", row.storeId, row.userId,
    ],
  });
}

before(async () => {
  await migrateAdminMetricsV1(await growthDatabase());
  await ensureAuthTables();
  const db = await database();

  // Owners: U1/U2/U3 consecutive WIB days; U4 exact 30-day window start; U5 old cohort;
  // U6 just before the window (excluded); UD demo store (excluded everywhere).
  await addUser("U1", "satu@warung.id", "2026-12-28T00:00:00+07:00", "S1", "Warung Satu");
  await addUser("U2", "dua@warung.id", "2026-12-27T23:59:00+07:00", "S2", "Warung Dua");
  await addUser("U3", "tiga@warung.id", "2026-12-20T10:00:00+07:00", "S3", "Warung Tiga");
  await addUser("U4", "empat@warung.id", "2026-11-29T00:00:00+07:00", "S4", "Warung Empat");
  await addUser("U5", "lama@warung.id", "2026-11-20T10:00:00+07:00", "S5", "Warung Lama");
  await addUser("U6", "batas@warung.id", "2026-11-28T23:59:59+07:00", "S6", "Warung Batas");
  await db.execute({ sql: "DELETE FROM stores WHERE id=?", args: ["S6"] }); // no store: tests account without store
  await addUser("UD", "demo@warung.id", "2026-12-27T12:00:00+07:00", "SD", "Warung Demo", true);

  await addProfile("S1", "U1", "Warung Satu", true);
  await addProfile("S2", "U2", "Warung Dua", true);
  await addProfile("S3", "U3", "Warung Tiga", true);
  await addProfile("S4", "U4", "Warung Empat", false);
  await addProfile("S5", "U5", "Warung Lama", true);
  await addProfile("SD", "UD", "Warung Demo", true);

  for (const userId of ["U1", "U2", "U3", "U5"]) {
    const storeId = `S${userId.slice(1)}`;
    await addMenu(storeId, userId, "m1", "Nasi Goreng", 15000, "nasi", 0);
  }
  await addMenu("S1", "U1", "m4", "Es Teh", 5000, "minuman", 1);
  await addMenu("S4", "U4", "m4", "Es Teh", 5000, "minuman", 0);
  await addMenu("S3", "U3", "m10", "Air Mineral", 3000, "minuman", 1);

  const nasi = (qty: number) => [{ menuId: "m1", name: "Nasi Goreng", qty, price: 15000 }];
  const esTeh = (qty: number) => [{ menuId: "m4", name: "Es Teh", qty, price: 5000 }];

  // Current WIB window (starts 2026-11-29 00:00 WIB).
  await addTx({ id: "T1", storeId: "S1", userId: "U1", at: "2026-12-28T12:00:00+07:00", source: "voice", items: nasi(2) });
  await addTx({ id: "T2", storeId: "S2", userId: "U2", at: "2026-12-27T23:59:30+07:00", source: "receipt", items: nasi(1) });
  await addTx({ id: "T3", storeId: "S3", userId: "U3", at: "2026-12-20T12:00:00+07:00", source: "kasir", items: nasi(3) });
  await addTx({ id: "T4", storeId: "S4", userId: "U4", at: "2026-12-27T09:00:00+07:00", source: "manual", items: esTeh(5) });
  await addTx({ id: "T5", storeId: "S1", userId: "U1", at: "2026-12-28T09:30:00+07:00", source: "kasir", items: esTeh(2) });
  await addTx({ id: "T6", storeId: "S2", userId: "U2", at: "2026-12-22T09:00:00+07:00", source: "voice", items: nasi(1), review: "pending" });
  await addTx({ id: "T7", storeId: "S3", userId: "U3", at: "2026-12-23T09:00:00+07:00", source: "voice", items: nasi(4), review: "discarded" });
  await addTx({ id: "T8", storeId: "SD", userId: "UD", at: "2026-12-28T09:00:00+07:00", source: "voice", items: nasi(10) });
  await addTx({ id: "T9", storeId: "S1", userId: "U1", at: "2026-12-28T08:00:00+07:00", type: "staff_meal", source: "manual", items: nasi(5) });
  await addTx({ id: "T10", storeId: "S3", userId: "U3", at: "2026-12-22T00:00:00+07:00", source: "voice", items: [{ menuId: "m10", name: "Air Mineral", qty: 1, price: 3000 }] });
  await addTx({ id: "P3", storeId: "S5", userId: "U5", at: "2026-11-29T00:00:00+07:00", source: "kasir", items: nasi(1) });

  // Previous WIB window (2026-10-30 00:00 – 2026-11-29 00:00 WIB).
  await addTx({ id: "P0", storeId: "S5", userId: "U5", at: "2026-10-29T23:59:59+07:00", source: "voice", items: nasi(9) });
  await addTx({ id: "P1", storeId: "S5", userId: "U5", at: "2026-11-25T09:00:00+07:00", source: "voice", items: nasi(1) });
  await addTx({ id: "P2", storeId: "S5", userId: "U5", at: "2026-11-28T23:59:00+07:00", source: "receipt", items: nasi(1) });

  // Access, vouchers, referrals.
  await db.executeMultiple(`
    INSERT INTO store_access(store_id,user_id,expires_at,revoked_at,revoke_reason,updated_at) VALUES
      ('S1','U1','2027-01-10T00:00:00Z','','','2026-12-28T00:00:00Z'),
      ('S2','U2','2026-12-01T00:00:00Z','','','2026-12-28T00:00:00Z'),
      ('S3','U3','2027-01-10T00:00:00Z','2026-12-20T00:00:00Z','uji','2026-12-28T00:00:00Z'),
      ('SD','UD','2027-01-10T00:00:00Z','','','2026-12-28T00:00:00Z');
    INSERT INTO access_exempt(user_id,created_at) VALUES ('U6','2026-11-28T00:00:00Z'),('UD','2026-12-27T00:00:00Z');
    INSERT INTO vouchers(id,code_norm,code_display,days,created_at,updated_at) VALUES ('V1','UJI7','UJI7',7,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');
    INSERT INTO voucher_redemptions(id,voucher_id,code_norm,store_id,user_id,days,redeemed_at) VALUES
      ('VR1','V1','UJI7','S3','U3',7,'2026-12-20T10:01:00+07:00'),
      ('VR2','V1','UJI7','SD','UD',7,'2026-12-27T12:01:00+07:00');
    INSERT INTO referrals(id,referrer_store_id,referrer_user_id,referred_store_id,referred_user_id,code,status,created_at) VALUES
      ('R1','S1','U1','S2','U2','AJAK1','rewarded','2026-12-27T23:59:10+07:00'),
      ('R2','S1','U1','S5','U5','AJAK1','pending','2026-11-20T10:00:00+07:00');
  `);

  // Bantuan reports (one on demo store must be excluded).
  await db.executeMultiple(`
    INSERT INTO support_tickets(id,store_id,user_id,subject,message,status,created_at,updated_at) VALUES
      ('K1','S1','U1','Tidak bisa ekspor','Pesan awal','new','2026-12-27T10:00:00+07:00','2026-12-28T09:00:00+07:00'),
      ('K2','S2','U2','Laporan salah','Pesan awal','in_progress','2026-12-26T10:00:00+07:00','2026-12-27T08:00:00+07:00'),
      ('K3','S3','U3','Saran fitur','Pesan awal','done','2026-12-25T10:00:00+07:00','2026-12-26T10:00:00+07:00'),
      ('K4','SD','UD','Demo','Pesan demo','new','2026-12-27T10:00:00+07:00','2026-12-28T10:00:00+07:00');
    INSERT INTO support_messages(ticket_id,sender,admin_id,body,created_at) VALUES
      ('K1','user','','Halo admin','2026-12-27T10:01:00+07:00'),
      ('K1','admin','admin1','Sedang dicek','2026-12-28T09:00:00+07:00'),
      ('K2','user','','Laporan salah catat','2026-12-26T10:01:00+07:00'),
      ('K3','user','','Terima kasih','2026-12-25T10:01:00+07:00'),
      ('K4','user','','demo','2026-12-27T10:01:00+07:00');
  `);
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

const dayStart = (value: string) => Date.parse(value);

test("WIB day and Monday-week helpers respect 07:00 UTC boundaries", () => {
  assert.equal(wibDayStartMs(dayStart("2026-12-28T00:00:00+07:00")), dayStart("2026-12-28T00:00:00+07:00"));
  assert.equal(wibDayStartMs(dayStart("2026-12-27T23:59:59+07:00")), dayStart("2026-12-27T00:00:00+07:00"));
  assert.equal(wibDayStartMs(dayStart("2026-12-28T06:59:59+07:00")), dayStart("2026-12-28T00:00:00+07:00"));
  assert.equal(wibDayStartMs(dayStart("2026-12-28T07:00:00+07:00")), dayStart("2026-12-28T00:00:00+07:00"));
  assert.equal(wibDayKey("2026-12-27T16:59:59Z"), "2026-12-27");
  assert.equal(wibDayKey("2026-12-27T17:00:00Z"), "2026-12-28");
  // 2026-12-28 is Monday; Sunday still belongs to the previous Monday's week.
  assert.equal(wibWeekStartMs(dayStart("2026-12-28T00:00:00+07:00")), dayStart("2026-12-28T00:00:00+07:00"));
  assert.equal(wibWeekStartMs(dayStart("2026-12-27T23:59:59+07:00")), dayStart("2026-12-21T00:00:00+07:00"));
  assert.equal(wibWeekStartMs(dayStart("2026-12-23T12:00:00+07:00")), dayStart("2026-12-21T00:00:00+07:00"));
});

test("admin_metrics_v1 migration is additive and idempotent", async () => {
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  await migrateAdminMetricsV1(db);
  const cols = (await db.execute("PRAGMA table_info(stores)")).rows.filter((row) => String(row.name) === "is_demo");
  assert.equal(cols.length, 1);
  const marker = await db.execute({ sql: "SELECT count(*) AS n FROM migrations WHERE name=?", args: [ADMIN_METRICS_V1] });
  assert.equal(Number(marker.rows[0].n), 1);
});

test("acquisition uses WIB day buckets, window edges, source precedence and excludes demo", async () => {
  const a = await acquisitionReal(NOW, 30);
  assert.equal(a.days, 30);
  assert.equal(a.total, 4);
  assert.deepEqual(a.sources, [
    { key: "referral", label: "Ajakan", count: 1 },
    { key: "voucher", label: "Voucher", count: 1 },
    { key: "direct", label: "Langsung", count: 2 },
  ]);
  assert.deepEqual(a.daily, [
    { day: "2026-11-29", total: 1, referral: 0, voucher: 0, direct: 1 },
    { day: "2026-12-20", total: 1, referral: 0, voucher: 1, direct: 0 },
    { day: "2026-12-27", total: 1, referral: 1, voucher: 0, direct: 0 },
    { day: "2026-12-28", total: 1, referral: 0, voucher: 0, direct: 1 },
  ]);
  assert.equal(a.demoStores, 1);
  assert.equal(a.updatedAt, new Date(NOW).toISOString());

  const empty = await acquisitionReal(FUTURE, 30);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.daily, []);
  assert.equal(empty.demoStores, 1);
});

test("funnel counts cohort steps, median days to first transaction, and monthly breakdown", async () => {
  const f = await funnelReal(NOW, 30);
  assert.deepEqual(f.steps.map((s) => [s.key, s.value]), [
    ["daftar", 4],
    ["toko_siap", 3],
    ["transaksi_pertama", 4],
    ["aktif_7_hari", 4],
  ]);
  assert.ok(f.medianDaysToFirstTx != null);
  assert.ok(Math.abs(f.medianDaysToFirstTx - (2 / 24 + 8 / 24) / 2) < 1e-9);
  assert.deepEqual(f.byMonth, [
    { month: "2026-12", daftar: 3, tokoSiap: 3, transaksiPertama: 3 },
    { month: "2026-11", daftar: 1, tokoSiap: 0, transaksiPertama: 1 },
  ]);
  assert.equal(f.demoStores, 1);

  const empty = await funnelReal(FUTURE, 30);
  assert.deepEqual(empty.steps.map((s) => s.value), [0, 0, 0, 0]);
  assert.equal(empty.medianDaysToFirstTx, null);
  assert.deepEqual(empty.byMonth, []);
});

test("feature usage groups transaction sources, compares previous window and excludes demo/flagged", async () => {
  const u = await featureUsageReal(NOW, 30);
  assert.equal(u.totalUses, 8);
  assert.equal(u.activeStores, 5);
  const byKey = Object.fromEntries(u.features.map((f) => [f.key, f]));
  assert.equal(byKey.voice.uses, 2);
  assert.equal(byKey.voice.prevUses, 1);
  assert.equal(byKey.voice.stores, 2);
  assert.equal(byKey.voice.reach, 0.4);
  assert.equal(byKey.voice.trend, 1);
  assert.equal(byKey.typed.uses, 5);
  assert.equal(byKey.typed.prevUses, 0);
  assert.equal(byKey.typed.stores, 4);
  assert.equal(byKey.typed.reach, 0.8);
  assert.equal(byKey.typed.trend, null);
  assert.equal(byKey.receipt.uses, 1);
  assert.equal(byKey.receipt.prevUses, 1);
  assert.equal(byKey.receipt.stores, 1);
  assert.equal(byKey.receipt.reach, 0.2);
  assert.equal(byKey.receipt.trend, 0);
  assert.equal(u.demoStores, 1);

  const empty = await featureUsageReal(FUTURE, 30);
  assert.equal(empty.totalUses, 0);
  assert.equal(empty.activeStores, 0);
  assert.ok(empty.features.every((f) => f.uses === 0 && f.prevUses === 0 && f.trend === null));
});

test("retention builds WIB Monday cohorts with observed cells only", async () => {
  const r = await retentionReal(NOW, 8);
  assert.equal(r.weeks, 8);
  assert.equal(r.demoStores, 1);
  const slim = r.cohorts.map((c) => ({ weekStart: c.weekStart, size: c.size, cells: c.cells }));
  assert.deepEqual(slim, [
    { weekStart: "2026-11-16", size: 1, cells: [0, 1, 0, 0, 0, 0, 0, null] },
    { weekStart: "2026-11-23", size: 2, cells: [0, 0, 0, 0, 0.5, 0, null, null] },
    { weekStart: "2026-12-14", size: 1, cells: [1, 1, 0, null, null, null, null, null] },
    { weekStart: "2026-12-21", size: 1, cells: [1, 0, null, null, null, null, null, null] },
    { weekStart: "2026-12-28", size: 1, cells: [1, null, null, null, null, null, null, null] },
  ]);
  const empty = await retentionReal(FUTURE, 8);
  assert.deepEqual(empty.cohorts, []);
  assert.equal(empty.demoStores, 1);
});

test("top products require at least 3 stores, aggregate only, and filter by category/days", async () => {
  const r = await topProductsReal({ days: 30 }, NOW);
  assert.equal(r.demoStores, 1);
  assert.equal(r.minProductStores, 3);
  assert.equal(r.products.length, 1);
  const p = r.products[0];
  assert.equal(p.rank, 1);
  assert.equal(p.name, "Nasi Goreng");
  assert.equal(p.category, "nasi");
  assert.equal(p.units, 7);
  assert.equal(p.revenue, 105000);
  assert.equal(p.stores, 4);
  assert.equal(p.prevUnits, 2);
  assert.equal(p.trend, 2.5);
  assert.equal(p.spark.length, 8);
  assert.equal(p.spark.reduce((a, b) => a + b, 0), 7);
  assert.deepEqual(r.totals, { units: 7, revenue: 105000, stores: 4 });

  const minuman = await topProductsReal({ days: 30, category: "minuman" }, NOW);
  assert.deepEqual(minuman.products, []);
  assert.deepEqual(minuman.totals, { units: 0, revenue: 0, stores: 0 });

  const nasi = await topProductsReal({ days: 30, category: "nasi" }, NOW);
  assert.equal(nasi.products.length, 1);

  // 7-day window: Nasi Goreng only sold by 2 stores -> hidden.
  const week = await topProductsReal({ days: 7 }, NOW);
  assert.deepEqual(week.products, []);
  assert.deepEqual(week.totals, { units: 0, revenue: 0, stores: 0 });

  const empty = await topProductsReal({ days: 90 }, FUTURE);
  assert.deepEqual(empty.products, []);
  assert.deepEqual(empty.totals, { units: 0, revenue: 0, stores: 0 });
});

test("feedback summary uses Bantuan reports, hides identity from analysts, excludes demo stores", async () => {
  const full = await feedbackSummaryReal(NOW, true);
  assert.deepEqual(full.counts, { new: 1, in_progress: 1, done: 1, total: 3 });
  assert.equal(full.demoStores, 1);
  assert.equal(full.items.length, 3);
  assert.deepEqual(full.items.map((item) => item.id), ["K1", "K2", "K3"]);
  const k1 = full.items[0];
  assert.equal(k1.storeName, "Warung Satu");
  assert.equal(k1.subject, "Tidak bisa ekspor");
  assert.equal(k1.status, "new");
  assert.equal(k1.messageCount, 2);
  assert.equal(k1.lastMessage, "Sedang dicek");
  assert.equal(k1.lastSender, "admin");
  assert.equal(k1.email, "satu@warung.id");

  const analyst = await feedbackSummaryReal(NOW, false);
  assert.deepEqual(analyst.counts, full.counts);
  assert.deepEqual(analyst.items, []);
  assert.ok(!JSON.stringify(analyst).includes("satu@warung.id"), "analyst feedback response exposes no email");
});

test("overview counts exclude demo stores", async () => {
  const o = await overviewReal(NOW);
  assert.equal(o.users, 6);
  assert.equal(o.stores, 5);
  assert.equal(o.activeAccess, 1);
  assert.equal(o.exempt, 1);
  assert.equal(o.redemptions, 1);
  assert.equal(o.pendingRef, 1);
  assert.equal(o.rewardedRef, 1);
  assert.equal(o.newTickets, 1);
  assert.equal(o.openTickets, 2);
  assert.equal(o.newUsers30d, 4);
  assert.equal(o.activeStores7d, 4);
  assert.equal(o.recentTickets.length, 3);
  assert.deepEqual(o.recentTickets.map((t) => t.id), ["K1", "K2", "K3"]);
  assert.equal(o.recentTickets[0].subject, "Tidak bisa ekspor");
  assert.equal(o.recentTickets[0].status, "new");
  assert.equal(o.recentTickets[0].lastMessage, "Sedang dicek");
  assert.equal(o.recentTickets[0].lastSender, "admin");
  assert.equal(o.demoStores, 1);
  assert.equal(o.updatedAt, new Date(NOW).toISOString());
});

test("access log labels use plain sentences and classify page visits", () => {
  assert.equal(adminActionLabel("login"), "Masuk ke admin");
  assert.equal(adminActionLabel("view.access_log"), "Membuka log akses");
  assert.equal(adminActionLabel("view.users_page"), "Membuka halaman pengguna");
  assert.equal(adminActionLabel("voucher.create"), "Membuat voucher");
  assert.equal(adminActionLabel("voucher.update"), "Mengubah voucher");
  assert.equal(adminActionLabel("user.access.extend"), "Memperpanjang akses akun");
  assert.equal(adminActionLabel("user.access.revoke"), "Mencabut akses akun");
  assert.equal(adminActionLabel("user.demo.set", "google:abc demo=1"), "Menandai toko sebagai demo");
  assert.equal(adminActionLabel("user.demo.set", "google:abc demo=0"), "Melepas tanda demo toko");
  assert.equal(adminActionLabel("support.reply"), "Membalas laporan bantuan");
  assert.equal(adminActionLabel("support.status.in_progress"), "Mengubah status laporan ke Diproses");
  assert.equal(adminActionLabel("referral.settings"), "Mengubah setelan referral");
  assert.equal(adminActionLabel("referral.cancel"), "Membatalkan referral");
  assert.equal(adminActionLabel("view.something_new"), "Membuka halaman admin");
  assert.equal(adminActionLabel("unknown.action"), "Aktivitas admin");
  assert.equal(isVisitAction("view.access_log"), true);
  assert.equal(isVisitAction("login"), false);
  assert.equal(isVisitAction("user.demo.set"), false);
});
