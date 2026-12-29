import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { database } from "../src/lib/server/db";
import { ensureStoreForUser, ensureTenancy, resetTenancyRuntimeCache } from "../src/lib/server/tenancy";
import { replaceMenu } from "../src/lib/server/menu";
import { SEED_MENU } from "../src/lib/menu";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-menu-preserve-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/preserve.db` });

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

async function ids(storeId: string) {
  const db = await database();
  const res = await db.execute({ sql: "SELECT id FROM store_menu_items WHERE store_id=? ORDER BY position, id", args: [storeId] });
  return res.rows.map((row) => String(row.id));
}

test("menu yang sengaja dihapus atau diganti pemilik tidak muncul lagi setelah seed ulang", async () => {
  await ensureTenancy();
  const userId = "google:menu-owner-edit";
  const storeId = await ensureStoreForUser(userId);
  assert.equal((await ids(storeId)).length, SEED_MENU.length);

  // Pemilik mengganti katalog dengan satu menu pilihan sendiri (menu awal dihapus).
  await replaceMenu({ storeId, userId }, [
    { id: "menu-sendiri", name: "Menu Sendiri", price: 12000, category: "nasi", aliases: ["sendiri"], active: true },
  ]);
  resetTenancyRuntimeCache();
  assert.equal(await ensureStoreForUser(userId), storeId);
  assert.deepEqual(await ids(storeId), ["menu-sendiri"]);

  // Pemilik menghapus menu terakhir; seed awal tetap tidak boleh masuk kembali.
  const db = await database();
  await db.execute({ sql: "DELETE FROM store_menu_items WHERE store_id=?", args: [storeId] });
  resetTenancyRuntimeCache();
  assert.equal(await ensureStoreForUser(userId), storeId);
  assert.deepEqual(await ids(storeId), []);
});
