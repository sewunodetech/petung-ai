/*
 * Optional, reversible transfer of unowned legacy rows into ONE existing account store.
 * Default is dry-run (prints counts only). Never prints row contents, names or emails.
 *
 * Move:   node --env-file=.env.local scripts/legacy-transfer.mjs --email <owner-email> --apply
 * Undo:   node --env-file=.env.local scripts/legacy-transfer.mjs --rollback --apply
 *
 * Requires tenancy_v1 already applied and the owner account to have opened the app once
 * (so its own stores row exists). All changes are wrapped in one transaction and recorded in
 * legacy_transfer_log so --rollback can restore the exact previous state.
 */
import { createHash } from "node:crypto";
import { createClient } from "@libsql/client";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const rollback = args.includes("--rollback");
const emailIndex = args.indexOf("--email");
const email = emailIndex >= 0 ? String(args[emailIndex + 1] ?? "").trim().toLowerCase() : "";
const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url || (!authToken && !url.startsWith("file:"))) {
  console.error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi");
  process.exit(1);
}
const db = createClient({ url, authToken: url.startsWith("file:") ? undefined : authToken, timeout: 15000 });

const storeIdForUser = (userId) => "w" + createHash("sha256").update(`store:${userId}`).digest("hex").slice(0, 15);
const hasTable = async (sql, name) => (await db.execute({ sql, args: [name] })).rows.length > 0;
const count = async (sql, args = []) => Number((await db.execute({ sql, args })).rows[0]?.n ?? 0);

async function migrate() {
  const ready = await count("SELECT count(*) n FROM migrations WHERE name='tenancy_v1'");
  if (!ready) throw new Error("Migrasi tenancy_v1 belum dijalankan; tidak ada yang diubah.");
  await db.execute(`CREATE TABLE IF NOT EXISTS legacy_transfer_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    row_key TEXT NOT NULL,
    store_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
}

async function report(emailArg) {
  const txLegacy = await count("SELECT count(*) n FROM transactions WHERE store_id='' AND user_id=''");
  const voiceLegacy = await hasTable("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", "voice_events")
    ? await count("SELECT count(*) n FROM voice_events WHERE store_id='' AND user_id=''") : 0;
  const legacyMenu = await hasTable("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", "menu_items")
    ? await count("SELECT count(*) n FROM menu_items") : 0;
  const legacyProfile = await hasTable("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", "settings")
    ? await count("SELECT count(*) n FROM settings WHERE key='store_profile'") : 0;
  const logRows = await count("SELECT count(*) n FROM legacy_transfer_log");
  const out = { apply, rollback, legacyTransactions: txLegacy, legacyVoiceEvents: voiceLegacy, legacyMenuItems: legacyMenu, legacyProfile, pendingTransferLog: logRows };
  if (emailArg) {
    const user = (await db.execute({ sql: "SELECT id FROM users WHERE lower(email)=?", args: [emailArg] })).rows[0];
    if (!user) throw new Error("Akun dengan email tersebut tidak ditemukan.");
    const store = (await db.execute({ sql: "SELECT id FROM stores WHERE user_id=?", args: [String(user.id)] })).rows[0];
    out.targetAccountFound = true;
    out.targetStoreExists = Boolean(store);
  }
  console.log(JSON.stringify(out, null, 2));
}

async function transfer(emailArg) {
  if (!emailArg) throw new Error("Sertakan --email <email-owner>");
  const user = (await db.execute({ sql: "SELECT id FROM users WHERE lower(email)=?", args: [emailArg] })).rows[0];
  if (!user) throw new Error("Akun dengan email tersebut tidak ditemukan.");
  const userId = String(user.id);
  const store = (await db.execute({ sql: "SELECT id FROM stores WHERE user_id=?", args: [userId] })).rows[0];
  if (!store) throw new Error("Akun belum punya toko. Buka aplikasi sekali dengan akun owner agar tokonya dibuat, lalu jalankan lagi.");
  const storeId = String(store.id);
  if (storeId !== storeIdForUser(userId)) throw new Error("Toko akun tidak cocok dengan pemetaan tenancy; tidak ada yang diubah.");
  const now = new Date().toISOString();
  const tx = await db.transaction("write");
  const result = { targetStoreFound: true, transactionsMoved: 0, voiceEventsMoved: 0, menuItemsCopied: 0, profileCopied: false };
  try {
    // Transactions: log ids first, then move all unowned rows into the owner's store.
    const txIds = (await tx.execute("SELECT id FROM transactions WHERE store_id='' AND user_id=''")).rows;
    for (const row of txIds) {
      await tx.execute({ sql: "INSERT INTO legacy_transfer_log(kind,row_key,store_id,user_id,created_at) VALUES ('transaction',?,?,?,?)", args: [String(row.id), storeId, userId, now] });
    }
    if (txIds.length) {
      await tx.execute({ sql: "UPDATE transactions SET store_id=?, user_id=? WHERE store_id='' AND user_id=''", args: [storeId, userId] });
    }
    result.transactionsMoved = txIds.length;

    // Voice events (optional table).
    const voiceExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='voice_events'")).rows.length > 0;
    if (voiceExists) {
      const cols = new Set((await tx.execute("PRAGMA table_info(voice_events)")).rows.map((r) => String(r.name)));
      if (cols.has("store_id")) {
        const voiceIds = (await tx.execute("SELECT id FROM voice_events WHERE store_id='' AND user_id=''")).rows;
        for (const row of voiceIds) {
          await tx.execute({ sql: "INSERT INTO legacy_transfer_log(kind,row_key,store_id,user_id,created_at) VALUES ('voice_event',?,?,?,?)", args: [String(row.id), storeId, userId, now] });
        }
        if (voiceIds.length) await tx.execute({ sql: "UPDATE voice_events SET store_id=?, user_id=? WHERE store_id='' AND user_id=''", args: [storeId, userId] });
        result.voiceEventsMoved = voiceIds.length;
      }
    }

    // Legacy profile -> owner's store profile only if owner has none yet.
    const settingsExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'")).rows.length > 0;
    if (settingsExists) {
      const legacyProfile = (await tx.execute("SELECT value, updated_at FROM settings WHERE key='store_profile'")).rows[0];
      const existingProfile = (await tx.execute({ sql: "SELECT 1 FROM store_profiles WHERE store_id=?", args: [storeId] })).rows.length > 0;
      if (legacyProfile && !existingProfile) {
        const inserted = await tx.execute({
          sql: "INSERT OR IGNORE INTO store_profiles(store_id,user_id,value,updated_at) VALUES (?,?,?,?)",
          args: [storeId, userId, String(legacyProfile.value), String(legacyProfile.updated_at || now)],
        });
        if (Number(inserted.rowsAffected)) {
          await tx.execute({ sql: "INSERT INTO legacy_transfer_log(kind,row_key,store_id,user_id,created_at) VALUES ('profile',?,?,?,?)", args: [storeId, storeId, userId, now] });
          result.profileCopied = true;
        }
      }
    }

    // Legacy menu -> add missing items into owner's store menu without overwriting existing items.
    const menuExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='menu_items'")).rows.length > 0;
    if (menuExists) {
      const legacyItems = (await tx.execute("SELECT id,name,price,category,aliases,position,active,archived_at FROM menu_items ORDER BY position,id")).rows;
      for (const item of legacyItems) {
        const inserted = await tx.execute({
          sql: `INSERT OR IGNORE INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position,active,archived_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)`,
          args: [storeId, String(item.id), userId, String(item.name), Number(item.price), String(item.category), String(item.aliases), Number(item.position), Number(item.active ?? 1), String(item.archived_at ?? "")],
        });
        if (Number(inserted.rowsAffected)) {
          await tx.execute({ sql: "INSERT INTO legacy_transfer_log(kind,row_key,store_id,user_id,created_at) VALUES ('menu_item',?,?,?,?)", args: [String(item.id), storeId, userId, now] });
          result.menuItemsCopied += 1;
        }
      }
    }
    await tx.commit();
    return result;
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  } finally {
    tx.close();
  }
}

async function undo() {
  const now = new Date().toISOString();
  const tx = await db.transaction("write");
  const result = { transactionsRestored: 0, voiceEventsRestored: 0, menuItemsRemoved: 0, profilesRemoved: 0 };
  try {
    const txLog = (await tx.execute("SELECT store_id FROM legacy_transfer_log WHERE kind='transaction'")).rows;
    for (const row of txLog) {
      const storeId = String(row.store_id);
      const res = await tx.execute({
        sql: "UPDATE transactions SET store_id='', user_id='' WHERE store_id=? AND id IN (SELECT row_key FROM legacy_transfer_log WHERE kind='transaction' AND store_id=?)",
        args: [storeId, storeId],
      });
      result.transactionsRestored += Number(res.rowsAffected);
    }
    const voiceLog = (await tx.execute("SELECT DISTINCT store_id FROM legacy_transfer_log WHERE kind='voice_event'")).rows;
    const voiceExists = (await tx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='voice_events'")).rows.length > 0;
    if (voiceExists) {
      for (const row of voiceLog) {
        const storeId = String(row.store_id);
        const res = await tx.execute({
          sql: "UPDATE voice_events SET store_id='', user_id='' WHERE store_id=? AND id IN (SELECT row_key FROM legacy_transfer_log WHERE kind='voice_event' AND store_id=?)",
          args: [storeId, storeId],
        });
        result.voiceEventsRestored += Number(res.rowsAffected);
      }
    }
    const menuLog = (await tx.execute("SELECT row_key, store_id FROM legacy_transfer_log WHERE kind='menu_item'")).rows;
    for (const row of menuLog) {
      const res = await tx.execute({ sql: "DELETE FROM store_menu_items WHERE store_id=? AND id=?", args: [String(row.store_id), String(row.row_key)] });
      result.menuItemsRemoved += Number(res.rowsAffected);
    }
    const profileLog = (await tx.execute("SELECT store_id FROM legacy_transfer_log WHERE kind='profile'")).rows;
    for (const row of profileLog) {
      const res = await tx.execute({ sql: "DELETE FROM store_profiles WHERE store_id=?", args: [String(row.store_id)] });
      result.profilesRemoved += Number(res.rowsAffected);
    }
    await tx.execute("DELETE FROM legacy_transfer_log");
    await tx.commit();
    return { ...result, undoneAt: now };
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  } finally {
    tx.close();
  }
}

try {
  await migrate();
  if (!apply) {
    await report(email);
  } else if (rollback) {
    console.log(JSON.stringify(await undo(), null, 2));
  } else {
    console.log(JSON.stringify(await transfer(email), null, 2));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "gagal");
  process.exitCode = 1;
} finally {
  db.close();
}
