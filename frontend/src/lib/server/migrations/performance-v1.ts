import "server-only";
import type { Client } from "@libsql/client";

export const PERFORMANCE_V1 = "performance_v1";

/**
 * Additive query indexes for the hot logged-in and voice paths. No table data is rewritten
 * or deleted; old indexes stay in place for rollback compatibility.
 */
export async function migratePerformanceV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PERFORMANCE_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PERFORMANCE_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.execute("CREATE INDEX IF NOT EXISTS stores_user_created ON stores(user_id, created_at, id)");
    await tx.execute("CREATE INDEX IF NOT EXISTS store_menu_items_store_position_id ON store_menu_items(store_id, position, id)");
    await tx.execute("CREATE INDEX IF NOT EXISTS transactions_store_at_created ON transactions(store_id, at_utc DESC, created_at DESC, id)");
    await tx.execute("CREATE INDEX IF NOT EXISTS access_grants_store_status_created ON access_grants(store_id, status, created_at DESC)");
    const voiceExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='voice_events'")).rows.length > 0;
    if (voiceExists) {
      await tx.execute("CREATE INDEX IF NOT EXISTS voice_events_store_user_seq ON voice_events(store_id, user_id, device, seq DESC)");
    }
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [PERFORMANCE_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PERFORMANCE_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
