import "server-only";
import type { Client } from "@libsql/client";

export const PAYMENT_PROMO_V1 = "payment_promo_v1";

/**
 * Additive promo marker for the first-payment discount. Existing submission rows
 * get the empty default, so old payers never consume a promo slot and remain
 * ineligible because they already have an approved payment.
 */
export async function migratePaymentPromoV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENT_PROMO_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENT_PROMO_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    const cols = new Set((await tx.execute("PRAGMA table_info(payment_submissions)")).rows.map((row) => String(row.name)));
    if (cols.size > 0 && !cols.has("promo_code")) {
      await tx.execute("ALTER TABLE payment_submissions ADD COLUMN promo_code TEXT NOT NULL DEFAULT ''");
    }
    await tx.execute("CREATE INDEX IF NOT EXISTS payment_submissions_promo_slot ON payment_submissions(promo_code, status, store_id)");
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [PAYMENT_PROMO_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENT_PROMO_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
