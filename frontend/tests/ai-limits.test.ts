import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST as transcribePost } from "../src/app/api/v1/transcribe/route";
import { POST as catchAllPost } from "../src/app/api/[...path]/route";
import { growthDatabase } from "../src/lib/server/growth/db";
import { consumeAiLimit, AI_DAILY_LIMITS } from "../src/lib/server/ai-limits";
import { database } from "../src/lib/server/db";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-ai-limits-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: `file:${folder}/test.db` });
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;

before(async () => {
  await growthDatabase();
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("daily AI limits: 100 voice and 30 receipt calls per account, separate accounts/days, clear 429", async () => {
  assert.deepEqual(AI_DAILY_LIMITS, { voice: 100, receipt: 30 });
  const now = Date.parse("2026-12-28T10:00:00+07:00");
  const a = { storeId: "store-a", userId: "user-a" };
  const b = { storeId: "store-b", userId: "user-b" };
  for (let i = 1; i <= 100; i++) {
    const out = await consumeAiLimit(a, "voice", now);
    assert.equal(out.count, i);
  }
  await assert.rejects(consumeAiLimit(a, "voice", now), (err: { status?: number; message?: string; retryAfter?: string }) =>
    err.status === 429 && /Batas harian suara \(100 per akun\) sudah habis/i.test(String(err.message)) && Number(err.retryAfter) > 0);
  // Separate account is unaffected and resets on the next WIB day.
  assert.equal((await consumeAiLimit(b, "voice", now)).count, 1);
  assert.equal((await consumeAiLimit(a, "voice", now + 86400_000)).count, 1);

  for (let i = 1; i <= 30; i++) {
    const out = await consumeAiLimit(a, "receipt", now);
    assert.equal(out.count, i);
  }
  await assert.rejects(consumeAiLimit(a, "receipt", now), (err: { status?: number; message?: string }) =>
    err.status === 429 && /Batas harian foto struk \(30 per akun\) sudah habis/i.test(String(err.message)));
  assert.equal((await consumeAiLimit(b, "receipt", now)).count, 1);
});

test("voice and receipt endpoints return 429 with clear message when the daily account quota is exhausted", async () => {
  // No Google env here -> local fallback store; route still consumes the account quota.
  let lastTranscribe: Response | null = null;
  for (let i = 0; i < 100; i++) {
    lastTranscribe = await transcribePost(new Request("http://localhost/api/v1/transcribe", { method: "POST" }));
    assert.notEqual(lastTranscribe.status, 429);
  }
  assert.notEqual(lastTranscribe!.status, 429);
  const blockedTranscribe = await transcribePost(new Request("http://localhost/api/v1/transcribe", { method: "POST" }));
  assert.equal(blockedTranscribe.status, 429);
  const transcribeBody = await blockedTranscribe.json() as { error: string };
  assert.match(transcribeBody.error, /Batas harian suara \(100 per akun\) sudah habis/i);
  assert.ok(Number(blockedTranscribe.headers.get("retry-after")) > 0);

  for (let i = 0; i < 30; i++) {
    const res = await catchAllPost(new Request("http://localhost/api/v1/receipts/parse", { method: "POST" }), {
      params: Promise.resolve({ path: ["v1", "receipts", "parse"] }),
    });
    assert.notEqual(res.status, 429);
  }
  const blockedReceipt = await catchAllPost(new Request("http://localhost/api/v1/receipts/parse", { method: "POST" }), {
    params: Promise.resolve({ path: ["v1", "receipts", "parse"] }),
  });
  assert.equal(blockedReceipt.status, 429);
  const receiptBody = await blockedReceipt.json() as { error: string };
  assert.match(receiptBody.error, /Batas harian foto struk \(30 per akun\) sudah habis/i);
});
