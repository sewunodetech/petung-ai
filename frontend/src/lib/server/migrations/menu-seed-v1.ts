import "server-only";
import type { Client } from "@libsql/client";

/**
 * Additive marker table for one-time default menu seeding (`store_menu_seed_v1`).
 * Existing stores are marked as already seeded so a future menu-seed fix never
 * changes their current menus. New stores are marked atomically when seeded.
 */
export const MENU_SEED_V1 = "store_menu_seed_v1";

export async function migrateMenuSeedV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [MENU_SEED_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [MENU_SEED_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.execute(`CREATE TABLE IF NOT EXISTS store_menu_seeds (
      store_id TEXT PRIMARY KEY,
      seeded_at TEXT NOT NULL
    )`);
    const storesExist = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stores'")).rows.length > 0;
    if (storesExist) {
      await tx.execute("INSERT OR IGNORE INTO store_menu_seeds(store_id, seeded_at) SELECT id, created_at FROM stores");
    }
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [MENU_SEED_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [MENU_SEED_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
