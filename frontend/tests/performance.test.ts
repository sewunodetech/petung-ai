import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { database } from "../src/lib/server/db";
import { growthDatabase } from "../src/lib/server/growth/db";
import { migratePerformanceV1, PERFORMANCE_V1 } from "../src/lib/server/migrations/performance-v1";

const root = path.join(import.meta.dirname, "..");
const folder = mkdtempSync(path.join(tmpdir(), "sebut-performance-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/perf.db` });

before(async () => { await growthDatabase(); });
after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("performance_v1 adds hot-path indexes without touching data and is idempotent", async () => {
  const db = await growthDatabase();
  const migrations = (await db.execute({ sql: "SELECT name FROM migrations WHERE name=?", args: [PERFORMANCE_V1] })).rows;
  assert.equal(migrations.length, 1);
  const indexes = new Set((await db.execute("SELECT name FROM sqlite_master WHERE type='index'")).rows.map((row) => String(row.name)));
  for (const name of [
    "stores_user_created",
    "store_menu_items_store_position_id",
    "transactions_store_at_created",
    "access_grants_store_status_created",
  ]) assert.ok(indexes.has(name), name);
  // Re-running the migration is a no-op (does not throw or duplicate rows).
  await migratePerformanceV1(db);
  const again = (await db.execute({ sql: "SELECT count(*) AS n FROM migrations WHERE name=?", args: [PERFORMANCE_V1] })).rows[0];
  assert.equal(Number(again.n), 1);
  // Legacy/search indexes are kept for rollback safety.
  assert.ok(indexes.has("transactions_store_at"));
  assert.ok(indexes.has("access_grants_store"));
});

test("landing is static ISR with responsive AVIF/WebP variants, lazy below-fold images and original PNGs kept", () => {
  const pageSource = readFileSync(path.join(root, "src/app/(site)/landing/page.tsx"), "utf8");
  assert.match(pageSource, /export const revalidate = 60;/);
  assert.doesNotMatch(pageSource, /force-dynamic/);
  assert.match(pageSource, /<picture>/);
  assert.match(pageSource, /loading="lazy"/);
  assert.match(pageSource, /image\/avif/);
  assert.match(pageSource, /image\/webp/);
  const voiceSource = readFileSync(path.join(root, "src/components/landing/VoiceDemoCard.tsx"), "utf8");
  assert.match(voiceSource, /image\/avif/);
  assert.match(voiceSource, /image\/webp/);

  for (const name of ["catat", "kasir", "laporan", "struk"]) {
    const png = path.join(root, `public/landing/screens/${name}.png`);
    assert.ok(statSync(png).size > 0, `${name}.png kept`);
    for (const width of [264, 334, 390]) {
      for (const ext of ["avif", "webp"]) {
        const file = path.join(root, `public/landing/screens/opt/${name}-${width}.${ext}`);
        const size = statSync(file).size;
        assert.ok(size > 0 && size < statSync(png).size, `${name}-${width}.${ext} smaller than PNG`);
      }
    }
  }
  const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.deepEqual(config.regions, ["sin1"]);
  const nextConfig = readFileSync(path.join(root, "next.config.ts"), "utf8");
  assert.match(nextConfig, /\/landing\/screens\/opt\/:path\*/);
  assert.match(nextConfig, /private, no-store/);
});
