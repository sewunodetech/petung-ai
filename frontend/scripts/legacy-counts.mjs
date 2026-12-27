/*
 * Read-only legacy data counts for tenancy_v1 (never prints rows, emails or names).
 * Usage: node --env-file=.env.local scripts/legacy-counts.mjs
 * Requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN. Safe to run against production only with owner approval.
 */
import { createClient } from "@libsql/client";

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url || (!authToken && !url.startsWith("file:"))) {
  console.error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi");
  process.exit(1);
}

const db = createClient({ url, authToken: url.startsWith("file:") ? undefined : authToken, timeout: 10000 });
const hasTable = async (name) => {
  const res = await db.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", args: [name] });
  return res.rows.length > 0;
};
const hasColumn = async (table, column) => {
  if (!(await hasTable(table))) return false;
  const res = await db.execute(`PRAGMA table_info(${table})`);
  return res.rows.some((row) => String(row.name) === column);
};
const count = async (sql) => Number((await db.execute(sql)).rows[0]?.n ?? 0);

try {
  const report = {};
  report.users = (await hasTable("users")) ? await count("SELECT count(*) AS n FROM users") : null;
  report.sessions = (await hasTable("sessions")) ? await count("SELECT count(*) AS n FROM sessions") : null;
  if (await hasTable("transactions")) {
    report.transactionsTotal = await count("SELECT count(*) AS n FROM transactions");
    if (await hasColumn("transactions", "store_id")) {
      report.legacyTransactionsUnowned = await count("SELECT count(*) AS n FROM transactions WHERE store_id='' OR user_id=''");
      const monthly = await db.execute("SELECT substr(at,1,7) AS month, count(*) AS n FROM transactions WHERE store_id='' OR user_id='' GROUP BY substr(at,1,7) ORDER BY month");
      report.legacyTransactionsByMonth = Object.fromEntries(monthly.rows.map((row) => [String(row.month || "tidak diketahui"), Number(row.n)]));
    } else {
      report.legacyTransactionsUnowned = report.transactionsTotal;
      const monthly = await db.execute("SELECT substr(at,1,7) AS month, count(*) AS n FROM transactions GROUP BY substr(at,1,7) ORDER BY month");
      report.legacyTransactionsByMonth = Object.fromEntries(monthly.rows.map((row) => [String(row.month || "tidak diketahui"), Number(row.n)]));
    }
  } else {
    report.transactionsTotal = null;
    report.legacyTransactionsUnowned = null;
    report.legacyTransactionsByMonth = null;
  }
  report.legacyMenuItemsGlobal = (await hasTable("menu_items")) ? await count("SELECT count(*) AS n FROM menu_items") : null;
  report.legacySettingsProfile = (await hasTable("settings"))
    ? await count("SELECT count(*) AS n FROM settings WHERE key='store_profile'")
    : null;
  if (await hasTable("voice_events")) {
    report.voiceEventsTotal = await count("SELECT count(*) AS n FROM voice_events");
    report.legacyVoiceEventsUnowned = (await hasColumn("voice_events", "store_id"))
      ? await count("SELECT count(*) AS n FROM voice_events WHERE store_id='' OR user_id=''")
      : report.voiceEventsTotal;
  } else {
    report.voiceEventsTotal = null;
    report.legacyVoiceEventsUnowned = null;
  }
  report.stores = (await hasTable("stores")) ? await count("SELECT count(*) AS n FROM stores") : null;
  report.storeProfiles = (await hasTable("store_profiles")) ? await count("SELECT count(*) AS n FROM store_profiles") : null;
  report.storeMenuItems = (await hasTable("store_menu_items")) ? await count("SELECT count(*) AS n FROM store_menu_items") : null;
  console.log(JSON.stringify(report, null, 2));
} finally {
  db.close();
}
