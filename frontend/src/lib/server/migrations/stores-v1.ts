import "server-only";
import type { Client } from "@libsql/client";

/**
 * PLANNED multi-warung migration (`stores_v1`). NOT wired into openDatabase() yet and
 * never run against a real database: run it deliberately once auth/per-user access exist.
 *
 * - creates `stores` and seeds the existing single store as id 'default' (name from settings.store_profile)
 * - adds `store_id TEXT NOT NULL DEFAULT 'default'` to transactions and menu_items, so all
 *   existing rows belong to the default warung and the PWA keeps working unchanged
 * - adds store-scoped indexes; menu_items keeps its global id PK for now (ids must stay unique)
 */
export const STORES_V1 = "stores_v1";

export const STORES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  city TEXT NOT NULL DEFAULT '',
  opening_time TEXT NOT NULL DEFAULT '07:00',
  closing_time TEXT NOT NULL DEFAULT '21:00',
  created_at TEXT NOT NULL
)`;

export async function migrateStoresV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [STORES_V1] });
  if (done.rows.length) return;
  const cols = async (table: string) => new Set((await db.execute(`PRAGMA table_info(${table})`)).rows.map((r) => String(r.name)));
  const tx = await cols("transactions");
  const menu = await cols("menu_items");
  await db.batch([
    STORES_TABLE_SQL,
    `INSERT INTO stores (id,name,opening_time,closing_time,created_at)
      SELECT 'default',
        COALESCE((SELECT json_extract(value,'$.name') FROM settings WHERE key='store_profile'),'Warung saya'),
        COALESCE((SELECT json_extract(value,'$.openingTime') FROM settings WHERE key='store_profile'),'07:00'),
        COALESCE((SELECT json_extract(value,'$.closingTime') FROM settings WHERE key='store_profile'),'21:00'),
        strftime('%Y-%m-%dT%H:%M:%fZ','now')
      ON CONFLICT(id) DO NOTHING`,
    ...(tx.has("store_id") ? [] : ["ALTER TABLE transactions ADD COLUMN store_id TEXT NOT NULL DEFAULT 'default'"]),
    ...(menu.has("store_id") ? [] : ["ALTER TABLE menu_items ADD COLUMN store_id TEXT NOT NULL DEFAULT 'default'"]),
    "CREATE INDEX IF NOT EXISTS transactions_store_at ON transactions(store_id, at_utc)",
    "CREATE INDEX IF NOT EXISTS menu_items_store ON menu_items(store_id, position)",
    { sql: "INSERT INTO migrations(name) VALUES (?) ON CONFLICT(name) DO NOTHING", args: [STORES_V1] },
  ], "write");
}
