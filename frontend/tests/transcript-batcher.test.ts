import assert from "node:assert/strict";
import test from "node:test";
import { LiveTranscript, RecognitionResultDeduper, TranscriptBatcher } from "../src/lib/transcript-batcher.ts";

class Clock {
  now = 0;
  next = 1;
  timers = new Map<number, { at: number; callback: () => void }>();

  set = (callback: () => void, delay: number) => {
    const id = this.next++;
    this.timers.set(id, { at: this.now + delay, callback });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  clear = (id: ReturnType<typeof setTimeout>) => this.timers.delete(id as unknown as number);
  advance(ms: number) {
    this.now += ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, timer]) => timer.at <= this.now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      this.timers.delete(due[0]);
      due[1].callback();
    }
  }
}

function setup() {
  const clock = new Clock();
  const batches: Array<{ id: string; transcript: string }> = [];
  let id = 0;
  const batcher = new TranscriptBatcher({
    onBatch: (batch) => batches.push(batch),
    makeId: () => `batch-${++id}`,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
    quietMs: 60_000, // timing-agnostic behaviour tests
  });
  return { clock, batches, batcher };
}

test("does not flush at 59 seconds and flushes at 60 seconds", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("nasi dua");
  clock.advance(59_000);
  assert.equal(batches.length, 0);
  clock.advance(999);
  assert.equal(batches.length, 0);
  clock.advance(1);
  assert.deepEqual(batches.map(({ id, transcript }) => ({ id, transcript })), [{ id: "batch-1", transcript: "nasi dua" }]);
});

test("speech activity resets the quiet deadline", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("nasi dua");
  clock.advance(59_000);
  batcher.activity();
  clock.advance(59_999);
  assert.equal(batches.length, 0);
  clock.advance(1);
  assert.equal(batches.length, 1);
});

test("long multi-sentence speech survives sub-60-second pauses and emits once", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("pagi tadi nasi dua");
  clock.advance(45_000);
  batcher.activity(); // a new interim hypothesis
  clock.advance(14_999);
  assert.equal(batches.length, 0);
  batcher.addFinal("lalu rendang satu");
  clock.advance(30_000);
  batcher.activity(); // speaker continues after another short pause
  clock.advance(59_999);
  assert.equal(batches.length, 0);
  clock.advance(1);
  assert.deepEqual(batches.map(({ transcript }) => transcript), ["pagi tadi nasi dua lalu rendang satu"]);
  clock.advance(120_000);
  assert.equal(batches.length, 1);
});

test("stop flushes a nonempty batch exactly once", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("rendang satu");
  batcher.stop();
  batcher.stop();
  clock.advance(120_000);
  assert.deepEqual(batches.map(({ id, transcript }) => ({ id, transcript })), [{ id: "batch-1", transcript: "rendang satu" }]);
});

test("late finals form a new stable batch after an earlier flush", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("es teh satu");
  clock.advance(60_000);
  batcher.addFinal("nasi satu");
  clock.advance(60_000);
  assert.deepEqual(batches.map(({ id, transcript }) => ({ id, transcript })), [
    { id: "batch-1", transcript: "es teh satu" },
    { id: "batch-2", transcript: "nasi satu" },
  ]);
});

test("stale timers and disposal cannot emit", () => {
  const { clock, batches, batcher } = setup();
  batcher.addFinal("ayam pop satu");
  clock.advance(30_000);
  batcher.activity();
  clock.advance(30_000);
  assert.equal(batches.length, 0);
  batcher.dispose();
  clock.advance(60_000);
  assert.equal(batches.length, 0);
});

test("dedupes repeated callbacks but permits the same phrase after recognition restart", () => {
  const dedupe = new RecognitionResultDeduper();
  dedupe.restart();
  assert.equal(dedupe.accept(0, "nasi dua"), true);
  assert.equal(dedupe.accept(0, "nasi dua"), false);
  dedupe.restart();
  assert.equal(dedupe.accept(0, "nasi dua"), true);
});

test("interim replaces interim while finals append across recognition restarts", () => {
  const live = new LiveTranscript();
  const dedupe = new RecognitionResultDeduper();
  dedupe.restart();
  assert.equal(live.replaceInterim("nasi du"), "nasi du");
  assert.equal(live.replaceInterim("nasi dua"), "nasi dua");
  assert.equal(dedupe.accept(0, "nasi dua"), true);
  assert.equal(live.appendFinal("nasi dua"), "nasi dua");
  assert.equal(live.replaceInterim("rendang sa"), "nasi dua rendang sa");
  dedupe.restart();
  assert.equal(dedupe.accept(0, "rendang satu"), true);
  assert.equal(live.appendFinal("rendang satu"), "nasi dua rendang satu");
  live.clear();
  assert.equal(live.value, "");
});

test("a new batch can emit while an earlier batch is still summarizing", () => {
  const clock = new Clock();
  const emitted: string[] = [];
  const unresolvedSummaries: Promise<void>[] = [];
  let id = 0;
  const batcher = new TranscriptBatcher({
    onBatch: (batch) => {
      emitted.push(batch.transcript);
      unresolvedSummaries.push(new Promise(() => undefined));
    },
    makeId: () => `batch-${++id}`,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
  });
  batcher.addFinal("batch pertama");
  clock.advance(60_000);
  batcher.addFinal("batch kedua");
  clock.advance(60_000);
  assert.deepEqual(emitted, ["batch pertama", "batch kedua"]);
  assert.equal(unresolvedSummaries.length, 2);
});

test("maxBatchMs flushes during nonstop rush-hour speech and maxChars bounds batch length", () => {
  const clock = new Clock();
  const batches: string[] = [];
  let id = 0;
  const batcher = new TranscriptBatcher({
    onBatch: (b) => batches.push(b.transcript),
    makeId: () => `rush-${++id}`,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
    quietMs: 10_000,
    maxBatchMs: 30_000,
    maxChars: 50,
  });
  // Continuous speech every 5s (never 10s quiet) must still flush at 30s!
  batcher.addFinal("nasi 1");
  for (let i = 0; i < 6; i++) {
    clock.advance(5_000);
    if (i < 5) batcher.addFinal("es teh 1");
  }
  assert.equal(batches.length, 1);
  assert.match(batches[0], /^nasi 1/);

  // Exceeding maxChars flushes immediately.
  batcher.addFinal("ini ucapan yang sangat panjang sekali melebihi batas karakter");
  assert.equal(batches.length, 2);
});
