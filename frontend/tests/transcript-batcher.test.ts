import assert from "node:assert/strict";
import test from "node:test";
import { adaptiveQuietMs, LiveTranscript, QUIET_FAST_MS, QUIET_HOLD_MS, QUIET_MS, RecognitionResultDeduper, TranscriptBatcher } from "../src/lib/transcript-batcher.ts";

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

test("adaptive quiet window speeds up on closing cues, holds on connectors, and emits deadlines", () => {
  assert.equal(adaptiveQuietMs("nasi rendang satu bayar qris"), QUIET_FAST_MS);
  assert.equal(adaptiveQuietMs("oke nasi ayam dua ya"), QUIET_FAST_MS);
  assert.equal(adaptiveQuietMs("nasi putih satu sama"), QUIET_HOLD_MS);
  assert.equal(adaptiveQuietMs("nasi rendang"), QUIET_MS);

  const clock = new Clock();
  const batches: string[] = [];
  const deadlines: Array<number | null> = [];
  const batcher = new TranscriptBatcher({
    onBatch: (b) => batches.push(b.transcript),
    onDeadline: (d) => deadlines.push(d),
    adaptive: true,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
  });

  // Closing cue flushes at QUIET_FAST_MS (2.5 s)
  batcher.addFinal("nasi rendang satu bayar qris");
  assert.equal(deadlines[deadlines.length - 1], clock.now + QUIET_FAST_MS);
  clock.advance(QUIET_FAST_MS - 1);
  assert.equal(batches.length, 0);
  clock.advance(1);
  assert.deepEqual(batches, ["nasi rendang satu bayar qris"]);
  assert.equal(deadlines[deadlines.length - 1], null);

  // Hanging connector holds until QUIET_HOLD_MS (6.5 s)
  batcher.addFinal("nasi putih satu sama");
  clock.advance(QUIET_MS);
  assert.equal(batches.length, 1);
  clock.advance(QUIET_HOLD_MS - QUIET_MS);
  assert.deepEqual(batches, ["nasi rendang satu bayar qris", "nasi putih satu sama"]);
});

test("setHeld pauses quiet auto-flush while STT uploads are in flight and resumes cleanly", () => {
  const clock = new Clock();
  const batches: string[] = [];
  const batcher = new TranscriptBatcher({
    onBatch: (b) => batches.push(b.transcript),
    quietMs: QUIET_MS,
    now: () => clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
  });

  batcher.addFinal("nasi putih dua");
  // Second audio clip is still uploading -> hold auto-flush
  batcher.setHeld(true);
  clock.advance(QUIET_MS * 3);
  assert.equal(batches.length, 0, "must not split order while STT upload is in flight");

  // Second clip arrives and queue becomes idle
  batcher.addFinal("sama rendang satu");
  batcher.setHeld(false);
  clock.advance(QUIET_MS - 1);
  assert.equal(batches.length, 0);
  clock.advance(1);
  assert.deepEqual(batches, ["nasi putih dua sama rendang satu"]);
});

test("a long continuation holds both quiet and maximum deadlines until delivery", () => {
  const clock = new Clock();
  const batches: string[] = [];
  const batcher = new TranscriptBatcher({
    onBatch: b => batches.push(b.transcript), maxBatchMs: 45_000,
    now: () => clock.now, setTimer: clock.set, clearTimer: clock.clear,
  });
  batcher.addFinal("nasi dua");
  clock.advance(1000);
  batcher.setHeld(true);
  clock.advance(46_000);
  assert.deepEqual(batches, []);
  batcher.addFinal("sama ayam satu");
  batcher.setHeld(false);
  clock.advance(10_000);
  assert.deepEqual(batches, ["nasi dua sama ayam satu"]);
});

test("missing-only clips expire without creating orders or tainting the next customer", () => {
  const { clock, batcher, batches } = setup();
  batcher.setHeld(true);
  batcher.markMissingClip();
  batcher.setHeld(false);
  clock.advance(60_000);
  assert.equal(batches.length, 0);
  batcher.addFinal("nasi satu");
  assert.equal(batcher.stop()?.lowConfidence, undefined);
  batcher.markMissingClip();
  assert.equal(batcher.stop(), null);
  batcher.addFinal("es teh satu");
  assert.equal(batcher.stop()?.incomplete, undefined);
});
