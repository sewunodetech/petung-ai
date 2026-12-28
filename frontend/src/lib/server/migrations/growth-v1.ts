import "server-only";
import type { Client } from "@libsql/client";

/**
 * Additive growth tables (`growth_v1`): vouchers, access ledger, referral,
 * support, and their settings. Nothing legacy is rewritten. Safe to run twice.
 */
export const GROWTH_V1 = "growth_v1";

export const GROWTH_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS vouchers (
    id TEXT PRIMARY KEY,
    code_norm TEXT NOT NULL UNIQUE,
    code_display TEXT NOT NULL,
    days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 365),
    active INTEGER NOT NULL DEFAULT 1,
    max_uses INTEGER CHECK(max_uses IS NULL OR max_uses >= 1),
    used_count INTEGER NOT NULL DEFAULT 0,
    valid_from TEXT NOT NULL DEFAULT '',
    valid_until TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS voucher_redemptions (
    id TEXT PRIMARY KEY,
    voucher_id TEXT NOT NULL,
    code_norm TEXT NOT NULL,
    store_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL UNIQUE,
    days INTEGER NOT NULL,
    redeemed_at TEXT NOT NULL,
    grant_id TEXT NOT NULL DEFAULT ''
  )`,
  "CREATE INDEX IF NOT EXISTS voucher_redemptions_voucher ON voucher_redemptions(voucher_id, redeemed_at)",
  `CREATE TABLE IF NOT EXISTS voucher_attempts (
    store_id TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS store_access (
    store_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL DEFAULT '',
    revoked_at TEXT NOT NULL DEFAULT '',
    revoke_reason TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS access_grants (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK(kind IN ('voucher','referral_invite','referral_reward','admin_extend')),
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
  )`,
  "CREATE INDEX IF NOT EXISTS access_grants_store ON access_grants(store_id, created_at)",
  "CREATE INDEX IF NOT EXISTS access_grants_source ON access_grants(source_id)",
  `CREATE TABLE IF NOT EXISTS access_exempt (
    user_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS referral_profiles (
    store_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    referrer_store_id TEXT NOT NULL,
    referrer_user_id TEXT NOT NULL,
    referred_store_id TEXT NOT NULL UNIQUE,
    referred_user_id TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','rewarded','cancelled')),
    reward_days INTEGER NOT NULL DEFAULT 0,
    invite_grant_id TEXT NOT NULL DEFAULT '',
    reward_grant_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    rewarded_at TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT NOT NULL DEFAULT '',
    cancelled_by TEXT NOT NULL DEFAULT '',
    cancel_reason TEXT NOT NULL DEFAULT ''
  )`,
  "CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer_store_id, created_at)",
  "CREATE INDEX IF NOT EXISTS referrals_status ON referrals(status)",
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','in_progress','done')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS support_tickets_store ON support_tickets(store_id, created_at)",
  "CREATE INDEX IF NOT EXISTS support_tickets_status ON support_tickets(status, updated_at)",
  `CREATE TABLE IF NOT EXISTS support_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL,
    sender TEXT NOT NULL CHECK(sender IN ('user','admin')),
    admin_id TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS support_messages_ticket ON support_messages(ticket_id, id)",
];

export async function migrateGrowthV1(db: Client) {
  const done = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [GROWTH_V1] });
  if (done.rows.length) return;
  const tx = await db.transaction("write");
  try {
    const inside = await tx.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [GROWTH_V1] });
    if (inside.rows.length) {
      await tx.commit();
      return;
    }
    await tx.executeMultiple(GROWTH_SCHEMA.join(";\n") + ";");
    const now = new Date().toISOString();
    // Default voucher code lives in the database (runtime lookup never hardcodes a code).
    await tx.execute({
      sql: `INSERT OR IGNORE INTO vouchers(id,code_norm,code_display,days,active,max_uses,used_count,valid_from,valid_until,created_at,updated_at,updated_by)
            VALUES ('v_sebut7hari','SEBUT7HARI','SEBUT7HARI',7,1,NULL,0,'','',?,?,'migration')`,
      args: [now, now],
    });
    await tx.execute({
      sql: "INSERT OR IGNORE INTO app_settings(key,value,updated_at) VALUES ('referral_reward_days','28',?)",
      args: [now],
    });
    // Accounts that already existed before this feature are grandfathered (never locked by expiry).
    const userTable = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'")).rows.length > 0;
    if (userTable) {
      await tx.execute("INSERT OR IGNORE INTO access_exempt(user_id,created_at) SELECT id, created_at FROM users");
    }
    await tx.execute({ sql: "INSERT INTO migrations(name) VALUES (?)", args: [GROWTH_V1] });
    await tx.commit();
  } catch (error) {
    try { await tx.rollback(); } catch {}
    const after = await db.execute({ sql: "SELECT 1 FROM migrations WHERE name=?", args: [GROWTH_V1] }).catch(() => null);
    if (after?.rows.length) return;
    throw error;
  } finally {
    tx.close();
  }
}
