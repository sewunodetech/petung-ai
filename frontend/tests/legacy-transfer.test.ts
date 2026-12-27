import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createClient } from "@libsql/client";
import { migrateTenancyV1 } from "../src/lib/server/migrations/tenancy-v1";

const storeIdForUser = (userId: string) => "w" + createHash("sha256").update(`store:${userId}`).digest("hex").slice(0, 15);

test("legacy-transfer moves legacy rows into one owner store with dry-run, apply and exact rollback", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "legacy-transfer-"));
  const file = path.join(folder, "test.db");
  const db = createClient({ url: `file:${file}` });
  const ownerId = "google:owner";
  const ownerStore = storeIdForUser(ownerId);
  try {
    await db.executeMultiple(`
      CREATE TABLE transactions (id TEXT PRIMARY KEY, type TEXT, at TEXT, at_utc TEXT, items TEXT, total INTEGER, source TEXT, note TEXT, transcript TEXT, payment_method TEXT, created_at TEXT, batch_id TEXT NOT NULL DEFAULT '');
      CREATE TABLE menu_items (id TEXT PRIMARY KEY, name TEXT, price INTEGER, category TEXT, aliases TEXT, position INTEGER, active INTEGER, archived_at TEXT);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
      CREATE TABLE voice_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, id TEXT NOT NULL, created_at INTEGER NOT NULL, stage TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL, correction TEXT NOT NULL DEFAULT '', corrected_at INTEGER, UNIQUE(device,id));
      CREATE TABLE migrations (name TEXT PRIMARY KEY);
    `);
    await db.execute({ sql: "INSERT INTO users(id,email,name,created_at,last_login_at) VALUES (?,?,?,?,?)", args: [ownerId, "owner@example.invalid", "Owner", "2026-12-01", "2026-12-01"] });
    for (let i = 1; i <= 3; i++) {
      await db.execute({
        sql: "INSERT INTO transactions (id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        args: [String(i).padStart(32, "a"), "sale", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00.000000000Z", "[]", 1000 * i, "manual", "", "", "", "2026-12-01T00:00:00Z"],
      });
    }
    await db.execute("INSERT INTO menu_items (id,name,price,category,aliases,position) VALUES ('legacy-item','Legacy Item',9000,'nasi','[]',5)");
    await db.execute("INSERT INTO settings VALUES ('store_profile','{\"name\":\"Legacy Store\",\"openingTime\":\"07:00\",\"closingTime\":\"21:00\",\"whatsappNumber\":\"\",\"onboardingComplete\":true}','2026-12-01T00:00:00Z')");
    await db.execute("INSERT INTO voice_events (device,id,created_at,stage,status,payload) VALUES ('dev','legacy-clip',1000,'stt','filtered','{}')");
    await migrateTenancyV1(db);
    // Owner has opened the app once: own store + own seeded menu exist.
    await db.execute({ sql: "INSERT INTO stores(id,user_id,name,city,opening_time,closing_time,created_at) VALUES (?,?,?,?,?,?,?)", args: [ownerStore, ownerId, "Owner Store", "", "07:00", "21:00", "2026-12-02T00:00:00Z"] });
    await db.execute({ sql: "INSERT INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position) VALUES (?,?,?,?,?,?,?,?)", args: [ownerStore, "nasi", ownerId, "Nasi", 5000, "nasi", "[]", 0] });

    const run = (...args: string[]) => {
      const res = spawnSync(process.execPath, ["scripts/legacy-transfer.mjs", ...args], {
        cwd: process.cwd(), encoding: "utf8", env: { ...process.env, TURSO_DATABASE_URL: `file:${file}`, TURSO_AUTH_TOKEN: "" }, timeout: 30000,
      });
      assert.equal(res.status, 0, res.stderr);
      return res.stdout;
    };

    // Dry run changes nothing and prints counts only.
    const dry = JSON.parse(run("--email", "owner@example.invalid"));
    assert.equal(dry.apply, false);
    assert.equal(dry.legacyTransactions, 3);
    assert.equal(dry.legacyVoiceEvents, 1);
    assert.equal(dry.legacyMenuItems, 1);
    assert.equal(dry.legacyProfile, 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM transactions WHERE store_id=''")).rows[0].n), 3);

    // Apply moves legacy rows to the owner's store and copies missing profile/menu.
    const moved = JSON.parse(run("--email", "owner@example.invalid", "--apply"));
    assert.equal(moved.transactionsMoved, 3);
    assert.equal(moved.voiceEventsMoved, 1);
    assert.equal(moved.menuItemsCopied, 1);
    assert.equal(moved.profileCopied, true);
    assert.equal(Number((await db.execute({ sql: "SELECT count(*) n FROM transactions WHERE store_id=?", args: [ownerStore] })).rows[0].n), 3);
    assert.equal(Number((await db.execute({ sql: "SELECT count(*) n FROM voice_events WHERE store_id=?", args: [ownerStore] })).rows[0].n), 1);
    assert.equal(Number((await db.execute({ sql: "SELECT count(*) n FROM store_menu_items WHERE store_id=?", args: [ownerStore] })).rows[0].n), 2);
    assert.equal(Number((await db.execute({ sql: "SELECT count(*) n FROM store_profiles WHERE store_id=?", args: [ownerStore] })).rows[0].n), 1);

    // Second apply is idempotent (no legacy rows left, nothing copied again).
    const again = JSON.parse(run("--email", "owner@example.invalid", "--apply"));
    assert.equal(again.transactionsMoved, 0);
    assert.equal(again.menuItemsCopied, 0);
    assert.equal(again.profileCopied, false);

    // Rollback restores legacy rows exactly and removes only script-inserted menu/profile rows.
    const undone = JSON.parse(run("--rollback", "--apply"));
    assert.equal(undone.transactionsRestored, 3);
    assert.equal(undone.voiceEventsRestored, 1);
    assert.equal(undone.menuItemsRemoved, 1);
    assert.equal(undone.profilesRemoved, 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM transactions WHERE store_id=''")).rows[0].n), 3);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM voice_events WHERE store_id=''")).rows[0].n), 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM store_menu_items WHERE store_id='nasi'")).rows[0].n), 0);
    assert.deepEqual((await db.execute({ sql: "SELECT id FROM store_menu_items WHERE store_id=?", args: [ownerStore] })).rows.map((r) => String(r.id)), ["nasi"]);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM store_profiles")).rows[0].n), 0);
    assert.equal((await db.execute("SELECT value FROM settings WHERE key='store_profile'")).rows.length, 1);
    assert.equal(Number((await db.execute("SELECT count(*) n FROM legacy_transfer_log")).rows[0].n), 0);
  } finally {
    db.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});
