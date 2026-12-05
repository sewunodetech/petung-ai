import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

for (const config of [
  { name: "missing URL and token", url: "", token: "" },
  { name: "missing token", url: "libsql://example.turso.io", token: "" },
  { name: "local file in development", url: "file:./data/petung.db", token: "test" },
  { name: "invalid URL", url: "invalid", token: "test" },
]) {
  test(`Turso configuration rejects ${config.name}`, () => {
    const result = spawnSync(process.execPath, ["--conditions=react-server", "--require", "tsx/cjs", "-e", `
      const {database} = require('./src/lib/server/db.ts');
      database().then(db => { db.close(); process.exitCode = 1; }).catch(error => {
        if (error.status !== 503) { process.exitCode = 1; return; }
        console.log('configuration rejected');
      });
    `], {
      cwd: process.cwd(), encoding: "utf8",
      env: { ...process.env, NODE_ENV: "development", TURSO_DATABASE_URL: config.url, TURSO_AUTH_TOKEN: config.token },
      timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /configuration rejected/);
  });
}
