import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { database } from "../src/lib/server/db";
import { ensureStoreForUser, ensureTenancy } from "../src/lib/server/tenancy";
import { storeIdForUser } from "../src/lib/server/ids";
import { SEED_MENU } from "../src/lib/menu";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-menu-seed-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/seed.db` });

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

async function menuRows(storeId: string) {
  const db = await database();
  const res = await db.execute({
    sql: "SELECT id, position, active FROM store_menu_items WHERE store_id=? ORDER BY position, id",
    args: [storeId],
  });
  return res.rows.map((row) => ({ id: String(row.id), position: Number(row.position), active: Number(row.active) }));
}

test("toko baru mendapat seluruh katalog awal SEED_MENU, bukan hanya Nasi Putih", async () => {
  await ensureTenancy();
  const userId = "google:menu-full";
  const storeId = await ensureStoreForUser(userId);
  const rows = await menuRows(storeId);
  assert.equal(rows.length, SEED_MENU.length);
  assert.deepEqual(rows.map((row) => row.id), SEED_MENU.map((item) => item.id));
  assert.deepEqual(rows.map((row) => row.position), SEED_MENU.map((_, position) => position));
  assert.ok(rows.every((row) => row.active === 1));
});

test("dua permintaan bersamaan untuk toko baru tetap menghasilkan satu kali seed lengkap tanpa duplikat", async () => {
  await ensureTenancy();
  const userId = "google:menu-concurrent";
  const [storeA, storeB] = await Promise.all([ensureStoreForUser(userId), ensureStoreForUser(userId)]);
  assert.equal(storeA, storeB);
  const rows = await menuRows(storeA);
  assert.equal(rows.length, SEED_MENU.length);
  assert.deepEqual(rows.map((row) => row.id), SEED_MENU.map((item) => item.id));
});

test("toko lama yang sudah punya satu item tidak diubah otomatis oleh kode seed baru", async () => {
  await ensureTenancy();
  const db = await database();
  const userId = "google:menu-existing";
  const storeId = storeIdForUser(userId);
  const now = new Date().toISOString();
  await db.execute({
    sql: "INSERT INTO stores(id,user_id,name,city,opening_time,closing_time,created_at) VALUES (?,?,?,?,?,?,?)",
    args: [storeId, userId, "Warung Lama", "", "07:00", "21:00", now],
  });
  await db.execute({
    sql: "INSERT INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position,active,archived_at) VALUES (?,?,?,?,?,?,?,?,1,'')",
    args: [storeId, "nasi", userId, "Nasi Putih", 5000, "nasi", JSON.stringify(["nasi"]), 0],
  });
  const ensured = await ensureStoreForUser(userId);
  assert.equal(ensured, storeId);
  const rows = await menuRows(storeId);
  assert.deepEqual(rows.map((row) => row.id), ["nasi"], "toko lama tetap 1 item, tidak diisi otomatis di luar perbaikan data terpisah");
});
