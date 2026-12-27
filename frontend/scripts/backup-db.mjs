/*
 * Read-only full SQL backup of the customer libSQL/Turso database, with restore verification.
 * Usage:
 *   node --env-file=.env.local scripts/backup-db.mjs [--out <folder>] [--label <name>]
 * Requires TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN for remote). Never prints rows or secrets.
 * Backup files are created with mode 600 outside the repo; never commit them.
 */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";

const args = process.argv.slice(2);
const argValue = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? String(args[index + 1] ?? "").trim() : "";
};
const outDir = path.resolve(argValue("--out") || path.join(homedir(), "Downloads", "mandor", "sebut-ai", "backup"));
const label = (argValue("--label") || "sebut-prod").replace(/[^a-zA-Z0-9_-]/g, "") || "sebut-prod";

const url = process.env.TURSO_DATABASE_URL?.trim();
const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
const localFile = Boolean(url?.startsWith("file:"));
if (!url || (!localFile && !authToken)) {
  console.error("TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN wajib diisi (kecuali url file:)");
  process.exit(1);
}

function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return String(value);
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

const db = createClient({ url, authToken: localFile ? undefined : authToken, timeout: 30000 });
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
mkdirSync(outDir, { recursive: true, mode: 0o700 });
const file = path.join(outDir, `${label}-${stamp}.sql`);
const tempFile = path.join(outDir, `.restore-check-${stamp}-${process.pid}.db`);

try {
  const master = (await db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'")).rows;
  const tables = master.filter((r) => String(r.type) === "table");
  const indexes = master.filter((r) => String(r.type) === "index");
  const views = master.filter((r) => String(r.type) === "view");
  const triggers = master.filter((r) => String(r.type) === "trigger");
  const counts = {};
  const parts = ["PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"];
  for (const r of tables) parts.push(`${String(r.sql)};`);
  for (const r of tables) {
    const table = String(r.name);
    const res = await db.execute(`SELECT * FROM "${table.replace(/"/g, '""')}"`);
    counts[table] = res.rows.length;
    if (!res.rows.length) continue;
    const cols = res.columns.map((column) => `"${String(column).replace(/"/g, '""')}"`).join(",");
    for (const row of res.rows) {
      const values = res.columns.map((column) => sqlValue(row[column])).join(",");
      parts.push(`INSERT INTO "${table.replace(/"/g, '""')}" (${cols}) VALUES (${values});`);
    }
  }
  for (const r of [...indexes, ...views, ...triggers]) parts.push(`${String(r.sql)};`);
  parts.push("COMMIT;");
  const sql = parts.join("\n") + "\n";
  writeFileSync(file, sql, { mode: 0o600 });
  chmodSync(file, 0o600);
  const sha = createHash("sha256").update(sql).digest("hex");

  const restored = createClient({ url: `file:${tempFile}` });
  try {
    await restored.executeMultiple(sql);
    const integrity = String((await restored.execute("PRAGMA integrity_check")).rows[0]?.integrity_check ?? "");
    const mismatch = [];
    for (const r of tables) {
      const table = String(r.name);
      const n = Number((await restored.execute(`SELECT count(*) n FROM "${table.replace(/"/g, '""')}"`)).rows[0].n);
      if (n !== counts[table]) mismatch.push({ table, source: counts[table], restored: n });
    }
    console.log(JSON.stringify({
      backupFile: file,
      bytes: statSync(file).size,
      sha256: sha,
      tables: tables.length,
      integrity,
      allTableCountsMatch: mismatch.length === 0,
      mismatches: mismatch,
      counts: { transactions: counts.transactions ?? 0, menu_items: counts.menu_items ?? 0, users: counts.users ?? 0, sessions: counts.sessions ?? 0 },
    }, null, 2));
    if (integrity !== "ok" || mismatch.length) process.exitCode = 2;
  } finally {
    restored.close();
    rmSync(tempFile, { force: true });
  }
} catch (error) {
  console.error("backup gagal:", error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
} finally {
  db.close();
}
