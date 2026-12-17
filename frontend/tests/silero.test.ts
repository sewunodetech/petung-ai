import assert from "node:assert/strict";
import test from "node:test";
import { SileroStream } from "../src/lib/silero";
import { VadSegmenter } from "../src/lib/vad";
import { prepareSilero, releaseSilero, SILERO_BYTES } from "../src/lib/silero-download";
import { readFileSync } from "node:fs";

function fixture() {
  const output: Array<[number, number | undefined]> = [];
  const statuses: string[] = [];
  let terminated = false;
  let sent = 0;
  const worker = {
    postMessage: (message: unknown) => { if (message instanceof Float32Array) sent++; },
    terminate: () => { terminated = true; },
    onmessage: (_event: { data: unknown }) => {},
  };
  const stream = new SileroStream(
    (frame, score) => output.push([frame.at, score]),
    status => statuses.push(status),
    () => worker as unknown as Worker,
    async () => ({ wasm: new Uint8Array(0), model: new Uint8Array(0) }),
  );
  const push = (at: number) => stream.push({ at, level: 0.1, pcm: new Float32Array(512) });
  const reply = (data: unknown) => worker.onmessage({ data });
  return { stream, push, reply, statuses, output, sent: () => sent, terminated: () => terminated };
}

test("toggle preloads both files once, shares progress with an early mic and reuses buffers on restart", async t => {
  t.after(releaseSilero);
  const calls = t.mock.method(globalThis, "fetch", async (path: string) =>
    new Response(readFileSync("public" + path.split("?")[0])));
  const progress: number[] = [];
  const first = prepareSilero(bytes => progress.push(bytes));
  assert.equal(calls.mock.callCount(), 2);
  const messages: unknown[] = [];
  const create = () => ({ postMessage: (m: unknown) => messages.push(m), terminate() {} }) as unknown as Worker;
  const mic = new SileroStream(() => {}, () => {}, create);
  const buffers = await first;
  mic.stop();
  assert.equal(progress.at(-1), SILERO_BYTES);
  assert.ok(progress[0] > 0 && progress[0] < SILERO_BYTES);
  const restart = new SileroStream(() => {}, () => {}, create);
  await first;
  restart.stop();
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(messages[0], buffers);
  assert.equal(messages[1], buffers);
});

test("a truncated download falls back, and releasing the failed download permits retry", async t => {
  t.after(releaseSilero);
  const calls = t.mock.method(globalThis, "fetch", async () => new Response("partial"));
  const download = prepareSilero(() => {});
  const statuses: string[] = [];
  const stream = new SileroStream(() => {}, s => statuses.push(s), () => ({ terminate() {} }) as Worker);
  await assert.rejects(download, /Incomplete/);
  assert.deepEqual(statuses, ["loading", "fallback"]);
  stream.stop();
  releaseSilero();
  await assert.rejects(prepareSilero(() => {}), /Incomplete/);
  assert.equal(calls.mock.callCount(), 4);
});

test("Silero uses energy during load, runs sequentially and drains pending PCM on stop", () => {
  const f = fixture();
  f.push(0);
  f.reply("ready");
  f.push(32);
  f.push(64);
  assert.equal(f.sent(), 1);
  f.reply(0.8);
  assert.equal(f.sent(), 2);
  f.stream.stop();
  f.reply(0.9);
  assert.deepEqual(f.statuses, ["loading", "active"]);
  assert.deepEqual(f.output, [[0, undefined], [32, 0.8], [64, undefined]]);
  assert.ok(f.terminated());
});

test("failure and backlog fall back without losing or duplicating frames", () => {
  for (const count of [1, 17]) {
    const f = fixture();
    f.reply("ready");
    for (let i = 0; i < count; i++) f.push(i);
    if (count === 1) f.reply("failed");
    f.push(count);
    assert.deepEqual(f.statuses, ["loading", "active", "fallback"]);
    assert.deepEqual(f.output, Array.from({ length: count + 1 }, (_, i) => [i, undefined]));
    assert.ok(f.terminated());
  }
});

test("Silero suppresses loud noise, starts quiet speech and preserves a soft ending", () => {
  const seg = new VadSegmenter({ adaptive: true, hangoverMs: 96 });
  for (let i = 0; i < 20; i++) assert.equal(seg.push(0.3, i * 32, 0.05), null);
  assert.equal(seg.push(0.001, 640, 0.9)?.type, "speech-start");
  for (let i = 1; i <= 9; i++) assert.equal(seg.push(0.001, 640 + i * 32, 0.4), null);
  assert.equal(seg.push(0, 1024, 0)?.type, "utterance-end");
});

test("Cache Storage serves Silero assets on subsequent visits with zero network calls and shares progress", async t => {
  t.after(releaseSilero);
  const store = new Map<string, Response>();
  const fakeCache = {
    match: async (url: string) => store.get(url)?.clone(),
    put: async (url: string, res: Response) => { store.set(url, res); },
    delete: async (url: string) => store.delete(url),
  };
  const origCaches = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = { open: async () => fakeCache };
  t.after(() => { (globalThis as { caches?: unknown }).caches = origCaches; });

  const calls = t.mock.method(globalThis, "fetch", async (path: string) =>
    new Response(readFileSync("public" + path.split("?")[0])));

  const firstProgress: number[] = [];
  const secondProgress: number[] = [];
  const p1 = prepareSilero(bytes => firstProgress.push(bytes));
  const p2 = prepareSilero(bytes => secondProgress.push(bytes));
  const [b1, b2] = await Promise.all([p1, p2]);
  assert.equal(b1, b2);
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(firstProgress.at(-1), SILERO_BYTES);
  assert.equal(secondProgress.at(-1), SILERO_BYTES);
  assert.equal(store.size, 2);

  // Simulate reopening the app (memory cleared, Cache Storage persists).
  releaseSilero();
  const cachedProgress: number[] = [];
  const b3 = await prepareSilero(bytes => cachedProgress.push(bytes));
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(cachedProgress.at(-1), SILERO_BYTES);
  assert.equal(b3.wasm.byteLength + b3.model.byteLength, SILERO_BYTES);
});
