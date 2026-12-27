import "server-only";
import type { Client } from "@libsql/client";

/** One-time snapshot: every account already registered before this release keeps full access. */
export const ACCESS_GRANDFATHER_V1 = "access_grandfather_v1";

export async function migrateAccessGrandfatherV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ACCESS_GRANDFATHER_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ACCESS_GRANDFATHER_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    const hasUsers = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'")).rows.length > 0;
    if (hasUsers) {
      await tx.execute("INSERT OR IGNORE INTO access_exempt(user_id,created_at) SELECT id, created_at FROM users");
    }
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [ACCESS_GRANDFATHER_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [ACCESS_GRANDFATHER_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
