import assert from "node:assert/strict";
import test from "node:test";
import { RecognitionResultDeduper, TranscriptBatcher } from "../src/lib/transcript-batcher.ts";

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
