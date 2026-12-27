import "server-only";
import { createClient, type Client } from "@libsql/client";
import { SEED_MENU } from "../menu";
import { ApiError } from "./http";

let connection: Promise<Client> | undefined;

export function database(): Promise<Client> {
  connection ??= openDatabase().catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function openDatabase() {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  // file: databases are allowed for local tests, and for local demos when ALLOW_LOCAL_DB=1 is set explicitly.
  const localFile = Boolean(url?.startsWith("file:")) && (process.env.NODE_ENV === "test" || process.env.ALLOW_LOCAL_DB === "1");
  if (!url || (!localFile && !authToken)) {
    throw new ApiError(503, "TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi");
  }
  if (!localFile) {
    let parsed: URL;
    try { parsed = new URL(url); } catch {
      throw new ApiError(503, "TURSO_DATABASE_URL tidak valid");
    }
    if (!["libsql:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      throw new ApiError(503, "TURSO_DATABASE_URL harus URL database remote libsql:// atau https://");
    }
  }
  const db = createClient({ url, authToken: localFile ? undefined : authToken, timeout: 5000 });
  try {
    if (localFile) await db.executeMultiple("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    // Fast path for already-initialized remote databases: skip 7+ DDL/migration round-trips on cold start.
    const ready = await db.execute("SELECT 1 FROM migrations WHERE name='schema_ready_v1'").catch(() => null);
    if (ready && ready.rows.length > 0) return db;
    await db.batch([
      `CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('sale','staff_meal','belanja_modal','operasional')),
        at TEXT NOT NULL, at_utc TEXT NOT NULL,
        items TEXT NOT NULL CHECK(json_valid(items) AND json_type(items) = 'array'),
        total INTEGER NOT NULL CHECK(total >= 0),
        source TEXT NOT NULL CHECK(source IN ('kasir','voice','receipt','manual')),
        note TEXT NOT NULL, transcript TEXT NOT NULL, payment_method TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT '', review_status TEXT NOT NULL DEFAULT '',
        unmatched TEXT NOT NULL DEFAULT '[]', is_demo INTEGER NOT NULL DEFAULT 0,
        batch_id TEXT NOT NULL DEFAULT '', batch_summary TEXT NOT NULL DEFAULT '',
        catalog TEXT NOT NULL DEFAULT '[]'
      )`,
      "CREATE INDEX IF NOT EXISTS transactions_at ON transactions(at_utc)",
      "CREATE INDEX IF NOT EXISTS transactions_type_at ON transactions(type, at_utc)",
      "CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)",
      `CREATE TABLE IF NOT EXISTS menu_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL,
        price INTEGER NOT NULL CHECK(price >= 0 AND price <= 1000000000),
        category TEXT NOT NULL CHECK(category IN ('nasi','lauk','sayur','minuman','tambahan')),
        aliases TEXT NOT NULL CHECK(json_valid(aliases) AND json_type(aliases) = 'array'),
        position INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        archived_at TEXT NOT NULL DEFAULT ''
      )`,
      ...SEED_MENU.map((item, position) => ({
        sql: `INSERT INTO menu_items (id,name,price,category,aliases,position)
          SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM migrations WHERE name='menu_seed_v1')
          ON CONFLICT(id) DO NOTHING`,
        args: [item.id, item.name, item.price, item.category, JSON.stringify(item.aliases), position],
      })),
      "INSERT INTO migrations(name) VALUES ('menu_seed_v1') ON CONFLICT(name) DO NOTHING",
    ], "write");
    await migrateCreatedAt(db);
    await migrateVoiceMetadata(db);
    await migrateMenuStatus(db);
    await db.execute("INSERT INTO migrations(name) VALUES ('schema_ready_v1') ON CONFLICT(name) DO NOTHING");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

async function migrateVoiceMetadata(db: Client) {
  const columns = await db.execute("PRAGMA table_info(transactions)");
  const known = new Set(columns.rows.map((column) => String(column.name)));
  const additions = [
    ["review_status", "review_status TEXT NOT NULL DEFAULT ''"],
    ["unmatched", "unmatched TEXT NOT NULL DEFAULT '[]'"],
    ["is_demo", "is_demo INTEGER NOT NULL DEFAULT 0"],
    ["batch_id", "batch_id TEXT NOT NULL DEFAULT ''"],
    ["batch_summary", "batch_summary TEXT NOT NULL DEFAULT ''"],
    ["catalog", "catalog TEXT NOT NULL DEFAULT '[]'"],
  ] as const;
  for (const [name, definition] of additions) {
    if (!known.has(name)) await db.execute(`ALTER TABLE transactions ADD COLUMN ${definition}`);
  }
  await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS transactions_batch_id ON transactions(batch_id) WHERE batch_id <> ''");
}

async function migrateMenuStatus(db: Client) {
  const columns = await db.execute("PRAGMA table_info(menu_items)");
  const known = new Set(columns.rows.map((column) => String(column.name)));
  if (!known.has("active")) await db.execute("ALTER TABLE menu_items ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
  if (!known.has("archived_at")) await db.execute("ALTER TABLE menu_items ADD COLUMN archived_at TEXT NOT NULL DEFAULT ''");
}

export async function migrateCreatedAt(db: Client) {
  const transaction = await db.transaction("write");
  try {
    const applied = await transaction.execute("SELECT name FROM migrations WHERE name='transaction_created_at_v1'");
    if (!applied.rows.length) {
      const columns = await transaction.execute("PRAGMA table_info(transactions)");
      if (!columns.rows.some((column) => column.name === "created_at")) {
        await transaction.execute("ALTER TABLE transactions ADD COLUMN created_at TEXT NOT NULL DEFAULT ''");
      }
      // Historical insertion times are unavailable. Keep the recorded transaction
      // time as a fallback and preserve all existing amounts and business dates.
      await transaction.execute("UPDATE transactions SET created_at=at WHERE created_at=''");
      await transaction.execute("INSERT INTO migrations(name) VALUES ('transaction_created_at_v1')");
    }
    await transaction.commit();
  } finally {
    transaction.close();
  }
}
