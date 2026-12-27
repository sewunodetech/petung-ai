import "server-only";
import type { Client } from "@libsql/client";

/** Additive daily AI usage counters (per store/account, WIB day). */
export const AI_LIMITS_V1 = "ai_limits_v1";

export async function migrateAiLimitsV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [AI_LIMITS_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [AI_LIMITS_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.execute(`CREATE TABLE IF NOT EXISTS ai_usage (
      store_id TEXT NOT NULL,
      day TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('voice','receipt')),
      count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
      updated_at TEXT NOT NULL,
      PRIMARY KEY(store_id, day, kind)
    )`);
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [AI_LIMITS_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [AI_LIMITS_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
