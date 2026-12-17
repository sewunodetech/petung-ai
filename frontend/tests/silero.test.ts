import assert from "node:assert/strict";
import test from "node:test";
import { SileroStream } from "../src/lib/silero";
import { VadSegmenter } from "../src/lib/vad";

function fixture() {
  const output: Array<[number, number | undefined]> = [];
  const statuses: string[] = [];
  let terminated = false;
  let sent = 0;
  const worker = {
    postMessage: () => { sent++; },
    terminate: () => { terminated = true; },
    onmessage: (_event: { data: unknown }) => {},
  };
  const stream = new SileroStream(
    (frame, score) => output.push([frame.at, score]),
    status => statuses.push(status),
    () => worker as unknown as Worker,
  );
  const push = (at: number) => stream.push({ at, level: 0.1, pcm: new Float32Array(512) });
  const reply = (data: unknown) => worker.onmessage({ data });
  return { stream, push, reply, statuses, output, sent: () => sent, terminated: () => terminated };
}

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
