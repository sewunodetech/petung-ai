/*
 * Mark/unmark a store as demo so admin analytics exclude it.
 * Usage:
 *   node --env-file=.env scripts/mark-demo-store.mjs --email <email-owner> [--off]
 *   node --env-file=.env scripts/mark-demo-store.mjs --store-id <store-id> [--off]
 * Requires TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN for remote). No email is printed.
 */
import { createClient } from "@libsql/client";

const args = process.argv.slice(2);
const off = args.includes("--off");
const emailIdx = args.indexOf("--email");
const storeIdx = args.indexOf("--store-id");
const email = emailIdx >= 0 ? String(args[emailIdx + 1] ?? "").trim().toLowerCase() : "";
const storeArg = storeIdx >= 0 ? String(args[storeIdx + 1] ?? "").trim() : "";
if ((!email && !storeArg) || (email && storeArg)) {
  console.error("Pakai: --email <email> ATAU --store-id <id> (opsional --off untuk melepas tanda demo)");
  process.exit(1);
}
const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url || (!authToken && !url.startsWith("file:"))) {
  console.error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi");
  process.exit(1);
}
const db = createClient({ url, authToken: url.startsWith("file:") ? undefined : authToken, timeout: 10000 });
try {
  const hasStores = (await db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stores'")).rows.length > 0;
  if (!hasStores) throw new Error("Tabel stores belum ada (migrasi tenancy_v1 belum berjalan).");
  const cols = new Set((await db.execute("PRAGMA table_info(stores)")).rows.map((row) => String(row.name)));
  if (!cols.has("is_demo")) await db.execute("ALTER TABLE stores ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0");
  let storeId = storeArg;
  if (!storeId) {
    const res = await db.execute({
      sql: "SELECT s.id FROM stores s JOIN users u ON u.id=s.user_id WHERE lower(u.email)=?",
      args: [email],
    });
    if (res.rows.length === 0) throw new Error("Toko untuk akun tersebut belum ada / akun tidak ditemukan.");
    if (res.rows.length > 1) throw new Error("Cocok ke lebih dari satu toko; gunakan --store-id.");
    storeId = String(res.rows[0].id);
  } else {
    const res = await db.execute({ sql: "SELECT id FROM stores WHERE id=?", args: [storeId] });
    if (!res.rows.length) throw new Error("Toko tidak ditemukan.");
  }
  await db.execute({ sql: "UPDATE stores SET is_demo=? WHERE id=?", args: [off ? 0 : 1, storeId] });
  const total = Number((await db.execute("SELECT count(*) AS n FROM stores WHERE is_demo=1")).rows[0].n);
  console.log(JSON.stringify({ ok: true, demo: !off, demoStoresTotal: total }));
} catch (error) {
  console.error(error instanceof Error ? error.message : "gagal");
  process.exitCode = 1;
} finally {
  db.close();
}
