import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { migrateTenancyV1, TENANCY_V1 } from "../src/lib/server/migrations/tenancy-v1";

const ROLLBACK_SQL = `
DROP TABLE IF EXISTS store_menu_items;
DROP TABLE IF EXISTS store_profiles;
DROP TABLE IF EXISTS stores;
DROP INDEX IF EXISTS transactions_store_at;
DROP INDEX IF EXISTS transactions_store_batch_id;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_batch_id ON transactions(batch_id) WHERE batch_id <> '';
DROP INDEX IF EXISTS voice_events_store;
DELETE FROM migrations WHERE name = 'tenancy_v1';
`;

test("tenancy_v1 migrates an old database safely twice, keeps legacy data and old SQL working, and rolls back", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "tenancy-migration-"));
  const db = createClient({ url: `file:${folder}/old.db` });
  try {
    // Old schema (before tenancy_v1) with synthetic legacy data.
    await db.executeMultiple(`
      CREATE TABLE transactions (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL, at_utc TEXT NOT NULL,
        items TEXT NOT NULL, total INTEGER NOT NULL, source TEXT NOT NULL, note TEXT NOT NULL,
        transcript TEXT NOT NULL, payment_method TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '',
        review_status TEXT NOT NULL DEFAULT '', unmatched TEXT NOT NULL DEFAULT '[]',
        is_demo INTEGER NOT NULL DEFAULT 0, batch_id TEXT NOT NULL DEFAULT '',
        batch_summary TEXT NOT NULL DEFAULT '', catalog TEXT NOT NULL DEFAULT '[]'
      );
      CREATE UNIQUE INDEX transactions_batch_id ON transactions(batch_id) WHERE batch_id <> '';
      CREATE TABLE menu_items (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, category TEXT NOT NULL,
        aliases TEXT NOT NULL, position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, archived_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE voice_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, id TEXT NOT NULL, created_at INTEGER NOT NULL,
        stage TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL, correction TEXT NOT NULL DEFAULT '',
        corrected_at INTEGER, UNIQUE(device,id)
      );
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
      CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE migrations (name TEXT PRIMARY KEY);
      INSERT INTO migrations(name) VALUES ('schema_ready_v1');
    `);
    for (let i = 0; i < 12; i++) {
      await db.execute({
        sql: `INSERT INTO transactions (id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at,batch_id)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [String(i).padStart(32, "0"), "sale", `2026-12-${String((i % 5) + 1).padStart(2, "0")}T10:00:00+07:00`,
          `2026-12-0${(i % 5) + 1}T03:00:00.000000000Z`, "[]", 1000 + i, "manual", "", "", "", "2026-12-01T00:00:00Z", ""],
      });
    }
    await db.execute("INSERT INTO menu_items (id,name,price,category,aliases,position) VALUES ('nasi','Nasi',5000,'nasi','[]',0)");
    await db.execute("INSERT INTO settings (key,value,updated_at) VALUES ('store_profile','{\"name\":\"Lama\"}','2026-12-01T00:00:00Z')");
    await db.execute("INSERT INTO voice_events (device,id,created_at,stage,status,payload) VALUES ('dev','clip-1',1000,'stt','filtered','{}')");
    await db.execute("INSERT INTO users (id,email,name,created_at,last_login_at) VALUES ('google:old','old@example.invalid','Lama','2026-12-01','2026-12-01')");
    await db.execute("INSERT INTO migrations(name) VALUES ('tenancy_v1_absent_placeholder')");

    const before = {
      tx: Number((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n),
      menu: Number((await db.execute("SELECT count(*) n FROM menu_items")).rows[0].n),
      profile: String((await db.execute("SELECT value FROM settings WHERE key='store_profile'")).rows[0].value),
      voice: Number((await db.execute("SELECT count(*) n FROM voice_events")).rows[0].n),
    };

    // Run twice: marker makes the second call a no-op.
    await migrateTenancyV1(db);
    await migrateTenancyV1(db);
    const markers = await db.execute({ sql: "SELECT count(*) n FROM migrations WHERE name=?", args: [TENANCY_V1] });
    assert.equal(Number(markers.rows[0].n), 1);

    // Legacy rows are preserved verbatim and unowned.
    assert.equal(Number((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n), before.tx);
    const legacyStates = await db.execute("SELECT DISTINCT store_id, user_id FROM transactions");
    assert.equal(legacyStates.rows.length, 1);
    assert.equal(String(legacyStates.rows[0].store_id), "");
    assert.equal(String(legacyStates.rows[0].user_id), "");
    assert.equal(Number((await db.execute("SELECT count(*) n FROM menu_items")).rows[0].n), before.menu);
    assert.equal(String((await db.execute("SELECT value FROM settings WHERE key='store_profile'")).rows[0].value), before.profile);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM voice_events")).rows[0].n), before.voice);
    assert.equal(String((await db.execute("SELECT store_id FROM voice_events LIMIT 1")).rows[0].store_id), "");

    // New tables and columns exist.
    const tables = (await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map((r) => String(r.name));
    for (const name of ["stores", "store_profiles", "store_menu_items"]) assert.ok(tables.includes(name), name);
    const cols = (await db.execute("PRAGMA table_info(transactions)")).rows.map((r) => String(r.name));
    assert.ok(cols.includes("store_id") && cols.includes("user_id"));
    const batchIndex = await db.execute("SELECT name FROM sqlite_master WHERE type='index' AND name='transactions_store_batch_id'");
    assert.equal(batchIndex.rows.length, 1);

    // Old code/SQL still works after migration (inserts without store_id/user_id get empty defaults).
    await db.execute({
      sql: `INSERT INTO transactions (id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at)
            VALUES ('ffffffffffffffffffffffffffffffff','sale','2026-12-20T10:00:00+07:00','2026-12-20T03:00:00.000000000Z','[]',500,'manual','','','','2026-12-20T00:00:00Z')`,
      args: [],
    });
    await db.execute("INSERT INTO menu_items (id,name,price,category,aliases,position) VALUES ('baru','Baru',2000,'nasi','[]',1)");
    await db.execute("INSERT INTO voice_events (device,id,created_at,stage,status,payload) VALUES ('dev','clip-2',2000,'stt','filtered','{}')");
    assert.equal(Number((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n), before.tx + 1);
    assert.equal(String((await db.execute("SELECT store_id FROM transactions WHERE id='ffffffffffffffffffffffffffffffff'")).rows[0].store_id), "");
    // New store data can coexist with the same menu id in another store.
    await db.execute("INSERT INTO store_menu_items (store_id,id,name,price,category,aliases,position) VALUES ('w1','nasi','Nasi',5000,'nasi','[]',0)");
    await db.execute("INSERT INTO store_menu_items (store_id,id,name,price,category,aliases,position) VALUES ('w2','nasi','Nasi',6000,'nasi','[]',0)");
    assert.equal(Number((await db.execute("SELECT count(*) n FROM store_menu_items")).rows[0].n), 2);

    // Rollback returns to the old shape while keeping every legacy row.
    await db.executeMultiple(ROLLBACK_SQL);
    assert.equal((await db.execute("SELECT count(*) n FROM migrations WHERE name='tenancy_v1'")).rows[0].n, 0);
    const remaining = (await db.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map((r) => String(r.name));
    assert.ok(!remaining.includes("stores") && !remaining.includes("store_profiles") && !remaining.includes("store_menu_items"));
    assert.equal(Number((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n), before.tx + 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM menu_items")).rows[0].n), before.menu + 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM voice_events")).rows[0].n), before.voice + 1);
    assert.equal(String((await db.execute("SELECT value FROM settings WHERE key='store_profile'")).rows[0].value), before.profile);
    // Can be applied again after rollback (idempotent, additive).
    await migrateTenancyV1(db);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM migrations WHERE name='tenancy_v1'")).rows[0].n), 1);
  } finally {
    db.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});
