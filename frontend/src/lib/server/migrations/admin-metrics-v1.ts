import "server-only";
import type { Client } from "@libsql/client";

/** Additive flag so demo stores can be excluded from admin analytics. */
export const ADMIN_METRICS_V1 = "admin_metrics_v1";

export async function migrateAdminMetricsV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ADMIN_METRICS_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ADMIN_METRICS_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    const cols = new Set((await tx.execute("PRAGMA table_info(stores)")).rows.map((row) => String(row.name)));
    if (!cols.has("is_demo")) await tx.execute("ALTER TABLE stores ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0");
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [ADMIN_METRICS_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ADMIN_METRICS_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
