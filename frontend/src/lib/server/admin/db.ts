import "server-only";
import type { Client } from "@libsql/client";
import { database } from "../db";

/*
 * Internal admin tables live in the customer Turso/libSQL database as separate
 * admin_* / analytics tables. Admin login, sessions, roles and the audit log never
 * share tables or cookies with customer Google accounts, and customer code paths
 * never read admin credentials. No demo/seed rows are created here.
 */
let schemaReady: Promise<Client> | undefined;

export function adminDatabase(): Promise<Client> {
  schemaReady ??= open().catch((error) => {
    schemaReady = undefined;
    throw error;
  });
  return schemaReady;
}

/** Test helper: drop cached schema promise (the shared customer connection stays open). */
export async function resetAdminDatabase() {
  schemaReady = undefined;
}

async function open(): Promise<Client> {
  const db = await database();
  await db.executeMultiple(ADMIN_SCHEMA);
  await migrateAccountLocation(db);
  return db;
}

/** Adds the location columns to accounts tables created before they existed. */
async function migrateAccountLocation(db: Client) {
  const cols = new Set((await db.execute("PRAGMA table_info(accounts)")).rows.map((r) => String(r.name)));
  const add = [
    ["province", "TEXT NOT NULL DEFAULT ''"],
    ["lat", "REAL CHECK(lat IS NULL OR lat BETWEEN -90 AND 90)"],
    ["lng", "REAL CHECK(lng IS NULL OR lng BETWEEN -180 AND 180)"],
  ].filter(([name]) => !cols.has(name));
  if (add.length) await db.batch(add.map(([name, type]) => `ALTER TABLE accounts ADD COLUMN ${name} ${type}`), "write");
}

export const PRODUCT_CATEGORIES = ["nasi", "lauk", "sayur", "minuman", "tambahan", "lainnya"] as const;
/** Minimum stores in a group before per-city product aggregates are shown (k-anonymity). */
export const MIN_GROUP_STORES = 5;

export const EVENT_NAMES = ["signup", "login", "feature.use", "error.client", "error.api"] as const;
export const FEATURES = ["kasir", "catat", "struk", "close", "dashboard", "analitik", "menu", "settings", "owner"] as const;

export const ADMIN_SCHEMA = `
CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super_admin','analyst')),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  store_name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  province TEXT NOT NULL DEFAULT '',
  lat REAL CHECK(lat IS NULL OR lat BETWEEN -90 AND 90),
  lng REAL CHECK(lng IS NULL OR lng BETWEEN -180 AND 180),
  source TEXT NOT NULL DEFAULT 'direct',
  plan TEXT NOT NULL DEFAULT 'free' CHECK(plan IN ('free','pro')),
  signed_up_at TEXT NOT NULL,
  activated_at TEXT NOT NULL DEFAULT '',
  last_active_at TEXT NOT NULL DEFAULT '',
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS product_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  account_id TEXT NOT NULL,
  tx_id TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL,
  product_key TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'lainnya',
  qty REAL NOT NULL CHECK(qty > 0),
  revenue INTEGER NOT NULL CHECK(revenue >= 0),
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS product_sales_at ON product_sales(at);
CREATE INDEX IF NOT EXISTS product_sales_key_at ON product_sales(product_key, at);
CREATE INDEX IF NOT EXISTS product_sales_account ON product_sales(account_id, at);
CREATE UNIQUE INDEX IF NOT EXISTS product_sales_tx_item ON product_sales(tx_id, product_key) WHERE tx_id <> '';
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  name TEXT NOT NULL CHECK(name IN ('signup','login','feature.use','error.client','error.api')),
  account_id TEXT NOT NULL DEFAULT '',
  feature TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS events_at ON events(at);
CREATE INDEX IF NOT EXISTS events_name_at ON events(name, at);
CREATE INDEX IF NOT EXISTS events_account_at ON events(account_id, at);
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  day TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  path TEXT NOT NULL,
  referrer_host TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT 'desktop' CHECK(device IN ('mobile','tablet','desktop')),
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS visits_day ON visits(day);
CREATE TABLE IF NOT EXISTS uptime_pings (
  at TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  account_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('note','nps')),
  score INTEGER CHECK(score IS NULL OR (score BETWEEN 0 AND 10)),
  body TEXT NOT NULL DEFAULT '' CHECK(length(body) <= 2000),
  seed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  admin_id TEXT NOT NULL,
  admin_username TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
CREATE TRIGGER IF NOT EXISTS access_log_no_update BEFORE UPDATE ON access_log
  BEGIN SELECT RAISE(ABORT, 'access_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS access_log_no_delete BEFORE DELETE ON access_log
  BEGIN SELECT RAISE(ABORT, 'access_log is append-only'); END;
`;
