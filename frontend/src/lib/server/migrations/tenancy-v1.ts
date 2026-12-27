import "server-only";
import type { Client } from "@libsql/client";

/**
 * Additive per-account store isolation (`tenancy_v1`).
 *
 * - adds new tables (stores, store_profiles, store_menu_items) with store_id + user_id
 * - adds store_id + user_id columns to transactions and voice_events with empty defaults,
 *   so every legacy row stays untouched and unowned (store_id = ''), never guessed
 * - never rewrites legacy rows or the legacy settings.store_profile key
 * - old code keeps working after rollback because new tables/indexes are separate and
 *   the added columns are optional
 */
export const TENANCY_V1 = "tenancy_v1";

export const TENANCY_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
    city TEXT NOT NULL DEFAULT '',
    opening_time TEXT NOT NULL DEFAULT '07:00',
    closing_time TEXT NOT NULL DEFAULT '21:00',
    created_at TEXT NOT NULL
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS stores_user ON stores(user_id) WHERE user_id <> ''",
  `CREATE TABLE IF NOT EXISTS store_profiles (
    store_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL CHECK(json_valid(value) AND json_type(value) = 'object'),
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS store_menu_items (
    store_id TEXT NOT NULL,
    id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    price INTEGER NOT NULL CHECK(price >= 0 AND price <= 1000000000),
    category TEXT NOT NULL CHECK(category IN ('nasi','lauk','sayur','minuman','tambahan')),
    aliases TEXT NOT NULL CHECK(json_valid(aliases) AND json_type(aliases) = 'array'),
    position INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    archived_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (store_id, id)
  )`,
  "CREATE INDEX IF NOT EXISTS store_menu_items_store ON store_menu_items(store_id, position)",
];

export async function migrateTenancyV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [TENANCY_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [TENANCY_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.executeMultiple(TENANCY_SCHEMA.join(";\n") + ";");
    const cols = async (table: string) => new Set((await tx.execute(`PRAGMA table_info(${table})`)).rows.map((row) => String(row.name)));
    const txCols = await cols("transactions");
    if (!txCols.has("store_id")) await tx.execute("ALTER TABLE transactions ADD COLUMN store_id TEXT NOT NULL DEFAULT ''");
    if (!txCols.has("user_id")) await tx.execute("ALTER TABLE transactions ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
    await tx.execute("CREATE INDEX IF NOT EXISTS transactions_store_at ON transactions(store_id, at_utc)");
    // Batch idempotency is per store: two accounts may use the same client batchId.
    await tx.execute("DROP INDEX IF EXISTS transactions_batch_id");
    await tx.execute("CREATE UNIQUE INDEX IF NOT EXISTS transactions_store_batch_id ON transactions(store_id, batch_id) WHERE batch_id <> ''");

    const voiceExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='voice_events'")).rows.length > 0;
    if (voiceExists) {
      const voiceCols = await cols("voice_events");
      if (!voiceCols.has("store_id")) await tx.execute("ALTER TABLE voice_events ADD COLUMN store_id TEXT NOT NULL DEFAULT ''");
      if (!voiceCols.has("user_id")) await tx.execute("ALTER TABLE voice_events ADD COLUMN user_id TEXT NOT NULL DEFAULT ''");
      await tx.execute("CREATE INDEX IF NOT EXISTS voice_events_store ON voice_events(store_id, device, seq DESC)");
    }
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [TENANCY_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    // Another instance may have completed the same additive migration concurrently.
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [TENANCY_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
