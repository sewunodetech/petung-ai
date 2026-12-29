import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { GET, POST } from "../src/app/api/[...path]/route";
import { createVoucher } from "../src/lib/server/growth/voucher";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { growthDatabase } from "../src/lib/server/growth/db";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-trial-offer-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/offer.db`,
  GOOGLE_CLIENT_ID: "offer-client",
  GOOGLE_CLIENT_SECRET: "offer-secret",
  LOGIN_ACCESS_MODE: "open",
  ALLOWED_LOGIN_EMAILS: "",
});
delete process.env.AUTH_ALLOWED_EMAILS;
delete process.env.AUTH_COOKIE_DOMAIN;
delete process.env.ACCESS_ENFORCEMENT_ENABLED;

type Method = "GET" | "POST";

async function call(cookie: string, method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await ({ GET, POST } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

let finalNewCookie = "";
let finalNewUserId = "";
let alreadyUsedCookie = "";

async function createSessionUser(id: string, email: string): Promise<{ cookie: string; userId: string }> {
  const db = await ensureAuthTables();
  const token = `token-${id}-${"x".repeat(32)}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const cookie = `petung_session=${token}`;
  const now = new Date().toISOString();
  await db.batch([
    { sql: "INSERT OR IGNORE INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,'',?,?)", args: [id, email, email.split("@")[0], now, now] },
    { sql: "INSERT OR REPLACE INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [tokenHash, id, Date.now() + 86_400_000, now] },
  ], "write");
  return { cookie, userId: id };
}

before(async () => {
  await growthDatabase();
  const fresh = await createSessionUser("google:offer-new", "offer-new@test.local");
  finalNewCookie = fresh.cookie;
  finalNewUserId = fresh.userId;
  const used = await createSessionUser("google:offer-used", "offer-used@test.local");
  alreadyUsedCookie = used.cookie;
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("akun baru yang belum aktif melihat ajakan SEBUT7HARI, lalu hilang setelah dipakai", async () => {
  const beforeRedeem = await call(finalNewCookie, "GET", "v1/access");
  assert.equal(beforeRedeem.status, 200);
  const beforeData = beforeRedeem.data as { access: { status: string }; trialVoucher?: { code: string; days: number } | null };
  assert.equal(beforeData.access.status, "none");
  assert.deepEqual(beforeData.trialVoucher, { code: "SEBUT7HARI", days: 7 });

  const redeem = await call(finalNewCookie, "POST", "v1/vouchers/redeem", { code: "SEBUT7HARI" });
  assert.equal(redeem.status, 200);
  assert.equal((redeem.data as { access: { remainingDays: number } }).access.remainingDays, 7);

  const afterRedeem = await call(finalNewCookie, "GET", "v1/access");
  const afterData = afterRedeem.data as { trialVoucher?: { code: string; days: number } | null };
  assert.equal(afterData.trialVoucher, null, "akun yang sudah memakai voucher tidak melihat ajakan lagi");
  assert.ok(finalNewUserId.length > 0);
});

test("ajakan tidak tampil jika voucher SEBUT7HARI nonaktif, kedaluwarsa, kuota habis, atau akun sudah pernah memakai voucher lain", async () => {
  // Akun ini memakai voucher lain terlebih dahulu.
  await createVoucher({ code: "COBALAIN", days: 3, active: true, maxUses: null, validFrom: "", validUntil: "" }, "test");
  const other = await call(alreadyUsedCookie, "POST", "v1/vouchers/redeem", { code: "COBALAIN" });
  assert.equal(other.status, 200);
  const usedData = (await call(alreadyUsedCookie, "GET", "v1/access")).data as { trialVoucher?: unknown };
  assert.equal(usedData.trialVoucher, null);

  const db = await database();
  const waitUser = await createSessionUser("google:offer-wait", "offer-wait@test.local");
  const original = await db.execute("SELECT active, max_uses, used_count, valid_from, valid_until FROM vouchers WHERE code_norm='SEBUT7HARI'");
  const row = original.rows[0] as Record<string, unknown>;
  try {
    await db.execute("UPDATE vouchers SET active=0 WHERE code_norm='SEBUT7HARI'");
    assert.equal(((await call(waitUser.cookie, "GET", "v1/access")).data as { trialVoucher?: unknown }).trialVoucher, null);

    await db.execute("UPDATE vouchers SET active=1, max_uses=1, used_count=1 WHERE code_norm='SEBUT7HARI'");
    assert.equal(((await call(waitUser.cookie, "GET", "v1/access")).data as { trialVoucher?: unknown }).trialVoucher, null);

    await db.execute("UPDATE vouchers SET active=1, max_uses=NULL, used_count=0, valid_until='2020-01-01T00:00:00.000Z' WHERE code_norm='SEBUT7HARI'");
    assert.equal(((await call(waitUser.cookie, "GET", "v1/access")).data as { trialVoucher?: unknown }).trialVoucher, null);
  } finally {
    await db.execute({
      sql: "UPDATE vouchers SET active=?, max_uses=?, used_count=?, valid_from=?, valid_until=? WHERE code_norm='SEBUT7HARI'",
      args: [row.active as number, row.max_uses as number | null, row.used_count as number, String(row.valid_from ?? ""), String(row.valid_until ?? "")],
    });
  }
  const restored = (await call(waitUser.cookie, "GET", "v1/access")).data as { trialVoucher?: { code: string; days: number } | null };
  assert.deepEqual(restored.trialVoucher, { code: "SEBUT7HARI", days: 7 });
});
