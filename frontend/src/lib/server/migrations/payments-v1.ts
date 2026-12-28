import "server-only";
import type { Client } from "@libsql/client";

export const PAYMENTS_V1 = "payments_v1";

export const DEFAULT_PAYMENT_CONFIG = {
  id: "paket_1",
  name: "Paket 1",
  price: 100000,
  days: 30,
  features: [
    "Akses penuh semua fitur Sebut AI",
    "Kasir suara & catat transaksi seharian",
    "Foto struk belanja & laporan laba harian",
    "Rekap Tutup Hari ke WhatsApp",
  ].join("\n"),
  waNumber: "6285745406075",
};

const ACCESS_GRANTS_TABLE = `CREATE TABLE access_grants (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK(kind IN ('voucher','referral_invite','referral_reward','admin_extend','payment')),
  source_id TEXT NOT NULL DEFAULT '',
  days INTEGER NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT NOT NULL DEFAULT '',
  cancelled_by TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT ''
)`;

/**
 * Additive payments schema (manual QRIS):
 * - payment_config: one editable package row (name, price, days, features, WA number, optional custom QRIS blob)
 * - payment_submissions: one row per uploaded proof; one pending per account via partial unique index
 * - access_grants CHECK is widened to allow kind='payment' (rebuild preserving every row)
 */
export async function migratePaymentsV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENTS_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENTS_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.execute(`CREATE TABLE IF NOT EXISTS payment_config (
      id TEXT PRIMARY KEY CHECK(id='paket_1'),
      name TEXT NOT NULL,
      price INTEGER NOT NULL CHECK(price BETWEEN 1000 AND 100000000),
      days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 365),
      features TEXT NOT NULL DEFAULT '',
      wa_number TEXT NOT NULL DEFAULT '',
      qris_mime TEXT NOT NULL DEFAULT '',
      qris_data BLOB,
      qris_updated_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )`);
    await tx.execute(`CREATE TABLE IF NOT EXISTS payment_submissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      store_id TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      package_name TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 0),
      days INTEGER NOT NULL CHECK(days >= 1),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      sender_name TEXT NOT NULL,
      paid_at TEXT NOT NULL DEFAULT '',
      proof_mime TEXT NOT NULL,
      proof_data BLOB NOT NULL,
      proof_size INTEGER NOT NULL,
      proof_sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL,
      reviewed_at TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reject_reason TEXT NOT NULL DEFAULT '',
      grant_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`);
    await tx.execute("CREATE UNIQUE INDEX IF NOT EXISTS payment_submissions_one_pending ON payment_submissions(store_id) WHERE status='pending'");
    await tx.execute("CREATE INDEX IF NOT EXISTS payment_submissions_store ON payment_submissions(store_id, created_at)");
    await tx.execute("CREATE INDEX IF NOT EXISTS payment_submissions_status ON payment_submissions(status, created_at)");

    const grants = (await tx.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='access_grants'")).rows[0];
    if (grants && !String(grants.sql ?? "").includes("'payment'")) {
      await tx.execute("ALTER TABLE access_grants RENAME TO access_grants_old");
      await tx.execute(ACCESS_GRANTS_TABLE);
      await tx.execute(`INSERT INTO access_grants(id,store_id,user_id,kind,source_id,days,starts_at,ends_at,status,created_at,created_by,cancelled_at,cancelled_by,cancel_reason)
        SELECT id,store_id,user_id,kind,source_id,days,starts_at,ends_at,status,created_at,created_by,cancelled_at,cancelled_by,cancel_reason FROM access_grants_old`);
      await tx.execute("DROP TABLE access_grants_old");
      await tx.execute("CREATE INDEX IF NOT EXISTS access_grants_store ON access_grants(store_id, created_at)");
      await tx.execute("CREATE INDEX IF NOT EXISTS access_grants_source ON access_grants(source_id)");
    } else if (!grants) {
      await tx.execute(ACCESS_GRANTS_TABLE);
      await tx.execute("CREATE INDEX IF NOT EXISTS access_grants_store ON access_grants(store_id, created_at)");
      await tx.execute("CREATE INDEX IF NOT EXISTS access_grants_source ON access_grants(source_id)");
    }
    // A payment can only ever create one access grant, even if an approval request is retried or raced.
    await tx.execute("CREATE UNIQUE INDEX IF NOT EXISTS access_grants_payment_once ON access_grants(source_id) WHERE kind='payment' AND source_id <> ''");

    const now = new Date().toISOString();
    await tx.execute({
      sql: `INSERT OR IGNORE INTO payment_config(id,name,price,days,features,wa_number,qris_mime,qris_data,qris_updated_at,updated_at,updated_by)
            VALUES (?,?,?,?,?,?,'',NULL,'',?,'migration')`,
      args: [
        DEFAULT_PAYMENT_CONFIG.id, DEFAULT_PAYMENT_CONFIG.name, DEFAULT_PAYMENT_CONFIG.price,
        DEFAULT_PAYMENT_CONFIG.days, DEFAULT_PAYMENT_CONFIG.features, DEFAULT_PAYMENT_CONFIG.waNumber, now,
      ],
    });
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [PAYMENTS_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [PAYMENTS_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
