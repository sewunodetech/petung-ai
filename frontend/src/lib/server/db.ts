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
  const localTest = process.env.NODE_ENV === "test" && url?.startsWith("file:");
  if (!url || (!localTest && !authToken)) {
    throw new ApiError(503, "TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi");
  }
  if (!localTest) {
    let parsed: URL;
    try { parsed = new URL(url); } catch {
      throw new ApiError(503, "TURSO_DATABASE_URL tidak valid");
    }
    if (!["libsql:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      throw new ApiError(503, "TURSO_DATABASE_URL harus URL database remote libsql:// atau https://");
    }
  }
  const db = createClient({ url, authToken: localTest ? undefined : authToken, timeout: 5000 });
  try {
    if (localTest) await db.executeMultiple("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    await db.batch([
      `CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('sale','staff_meal','belanja_modal','operasional')),
        at TEXT NOT NULL, at_utc TEXT NOT NULL,
        items TEXT NOT NULL CHECK(json_valid(items) AND json_type(items) = 'array'),
        total INTEGER NOT NULL CHECK(total >= 0),
        source TEXT NOT NULL CHECK(source IN ('kasir','voice','receipt','manual')),
        note TEXT NOT NULL, transcript TEXT NOT NULL, payment_method TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS transactions_at ON transactions(at_utc)",
      "CREATE INDEX IF NOT EXISTS transactions_type_at ON transactions(type, at_utc)",
      "CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)",
      `CREATE TABLE IF NOT EXISTS menu_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL,
        price INTEGER NOT NULL CHECK(price >= 0 AND price <= 1000000000),
        category TEXT NOT NULL CHECK(category IN ('nasi','lauk','sayur','minuman','tambahan')),
        aliases TEXT NOT NULL CHECK(json_valid(aliases) AND json_type(aliases) = 'array'),
        position INTEGER NOT NULL
      )`,
      ...SEED_MENU.map((item, position) => ({
        sql: `INSERT INTO menu_items (id,name,price,category,aliases,position)
          SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM migrations WHERE name='menu_seed_v1')
          ON CONFLICT(id) DO NOTHING`,
        args: [item.id, item.name, item.price, item.category, JSON.stringify(item.aliases), position],
      })),
      "INSERT INTO migrations(name) VALUES ('menu_seed_v1') ON CONFLICT(name) DO NOTHING",
    ], "write");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
