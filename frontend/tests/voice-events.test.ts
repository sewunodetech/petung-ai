import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { database } from "../src/lib/server/db";
import { voiceEvents } from "../src/lib/server/voice-events";
import { handleTranscribe } from "../src/lib/server/transcribe";
import { TranscriptBatcher } from "../src/lib/transcript-batcher";
import { HISTORY_REVIEW, voiceReview } from "../src/lib/voice-batches";
import { saveVoiceBatch } from "../src/lib/server/store";
import { localStoreContext } from "../src/lib/server/tenancy";
import { SEED_MENU } from "../src/lib/menu";

const dir = mkdtempSync(join(tmpdir(), "voice-history-"));
Object.assign(process.env, { NODE_ENV: "test", TURSO_DATABASE_URL: "file:" + join(dir, "test.db") });
after(async () => {
  (await database()).close();
  await rm(dir, { recursive: true, maxRetries: 8, retryDelay: 200 });
});

const key = "a".repeat(64);
const other = "b".repeat(64);
function request(method: string, data?: unknown, device = key, origin = "https://unit.test", query = "") {
  return voiceEvents(new Request("https://unit.test/api/v1/voice-events" + query, {
    method, headers: { "x-voice-key": device, origin }, body: data === undefined ? undefined : JSON.stringify(data),
  }));
}
const event = { id: "event-1234", stage: "stt", status: "filtered", raw: "ST 1", reason: "filter" };

test("voice history rejects missing capability, cross-origin access and extra fields", async () => {
  assert.equal((await request("GET", undefined, "")).status, 403);
  assert.equal((await request("POST", event, key, "https://other.test")).status, 403);
  for (const data of [{ ...event, audio: "secret" }, { ...event, raw: "a".repeat(4001) }, { ...event, status: "other" }]) {
    assert.equal((await request("POST", data)).status, 400);
  }
});

test("ignored STT survives corrections, retries and review without creating a sale or leaking across devices", async () => {
  const db = await database();
  const before = await db.execute("SELECT count(*) n FROM transactions");
  const input = { ...event, raw: "ST 1 person@example.org", summary: "person@example.org", cut: "pause", durationMs: 472 };
  assert.equal((await request("POST", input)).status, 200);
  await request("POST", input);
  assert.equal((await (await request("GET", undefined, other)).json()).events.length, 0);
  const edit = { id: event.id, correction: "Es teh satu person@example.org" };
  assert.equal((await request("PATCH", edit, other)).status, 404);
  assert.equal((await request("PATCH", edit)).status, 200);
  await request("POST", { ...event, stage: "batch", status: "pending", transcript: "Es teh satu" });
  await request("POST", event);
  const { events } = await (await request("GET")).json();
  assert.equal(events.length, 1);
  assert.equal(events[0].status, "pending");
  assert.equal(events[0].durationMs, 472);
  assert.match(events[0].raw, /^ST 1/);
  assert.match(events[0].correction, /^Es teh satu/);
  assert.doesNotMatch(JSON.stringify(events), /example\.org/);
  assert.equal((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n, before.rows[0].n);
  await request("DELETE", undefined, other);
  assert.equal((await (await request("GET")).json()).events.length, 1);
  await request("DELETE");
  assert.equal((await (await request("GET")).json()).events.length, 0);
});

test("history pagination and retention on an existing initialized database", async () => {
  const db = await database();
  for (let n = 0; n < 22; n++) {
    assert.equal((await request("POST", { ...event, id: "clip-000" + n })).status, 200);
  }
  await db.execute("UPDATE voice_events SET created_at=1 WHERE id='clip-0000'");
  const page = await (await request("GET")).json();
  assert.equal(page.events.length, 20);
  const second = await (await request("GET", undefined, key, undefined, "?before=" + page.next)).json();
  assert.deepEqual(second.events.map((r: {id: string}) => r.id), ["clip-0001"]);
  assert.equal((await db.execute("SELECT count(*) n FROM voice_events")).rows[0].n, 21);
});

test("raw speech is redacted before filtering and clip links reset on batch boundaries", async () => {
  const fd = new FormData();
  fd.set("audio", new Blob(["stub"]), "a.wav");
  fd.set("includeRaw", "1");
  const res = await handleTranscribe(new Request("https://unit.test", { method: "POST", body: fd }),
    { TRANSCRIBE_API_KEY: "stub" }, async () => Response.json({
      text: "ST 1 person@example.org", segments: [{ text: "ST 1", no_speech_prob: 0.99 }],
    }));
  const data = await res.json();
  assert.equal(data.text, "");
  assert.match(data.raw, /^ST 1/);
  assert.doesNotMatch(data.raw, /example\.org/);
  const b = new TranscriptBatcher({ onBatch() {}, makeId: () => "test-batch" });
  b.addFinal("Es teh", false, "clip-0001");
  b.addFinal("satu", false, "clip-0002");
  assert.deepEqual(b.stop()?.clips, ["clip-0001","clip-0002"]);
  b.addFinal("satu");
  assert.equal(b.stop()?.clips, undefined);
});

test("replaying a corrected filtered clip twice creates one pending transaction", async () => {
  await request("POST", event);
  const edit = await request("PATCH", { id: event.id, correction: "Es teh satu" });
  const { correction } = await edit.json();
  const clip = { id: event.id, createdAt: new Date().toISOString(), transcript: correction, fromHistory: true };
  const entry = {
    type: "sale", items: [{ menuId: "es-teh", qty: 1 }], ...voiceReview(clip, []),
  };
  const submission = { batchId: clip.id, at: clip.createdAt, transcript: correction, catalog: SEED_MENU, entries: [entry] };
  const first = await saveVoiceBatch(await localStoreContext(), submission);
  const retry = await saveVoiceBatch(await localStoreContext(), submission);
  assert.equal(first.transactions[0].reviewStatus, "pending");
  assert.deepEqual(first.transactions[0].unmatched, [HISTORY_REVIEW]);
  assert.equal(retry.replayed, true);
  assert.equal(retry.transactions[0].id, first.transactions[0].id);
  const db = await database();
  assert.equal((await db.execute("SELECT count(*) n FROM transactions")).rows[0].n, 1);
});
