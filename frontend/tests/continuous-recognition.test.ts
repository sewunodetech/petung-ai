import assert from "node:assert/strict";
import test from "node:test";
import { ContinuousRecognizer, type SR, type SREvent } from "../src/lib/continuous-recognition";
import { TranscriptBatcher, type TranscriptBatch } from "../src/lib/transcript-batcher";

class FakeSR implements SR {
  static instances: FakeSR[] = [];
  lang = ""; continuous = false; interimResults = false;
  onresult: ((event: SREvent) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  results: { isFinal: boolean; 0: { transcript: string } }[] = [];
  started = false;
  constructor() { FakeSR.instances.push(this); }
  start() { this.started = true; }
  stop() { this.end(); }
  interim(text: string) {
    const last = this.results.at(-1);
    if (last && !last.isFinal) last[0].transcript = text; else this.results.push({ isFinal: false, 0: { transcript: text } });
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
  }
  final(text: string) {
    const last = this.results.at(-1);
    if (last && !last.isFinal) { last.isFinal = true; last[0].transcript = text; } else this.results.push({ isFinal: true, 0: { transcript: text } });
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
  }
  end() { this.started = false; this.onend?.(); }
}

/** Manual clock so 60 s quiet windows are deterministic. */
function clock() {
  let now = 0; let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn: () => void, delay: number) => { const id = ++seq; timers.set(id, { at: now + delay, fn }); return id as unknown as ReturnType<typeof setTimeout>; },
    clear: (id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = target;
    },
    now: () => now,
  };
}

function setup() {
  FakeSR.instances = [];
  const c = clock();
  const batches: TranscriptBatch[] = [];
  let live = "";
  let ended = 0;
  const batcher = new TranscriptBatcher({ onBatch: (b) => { batches.push(b); rec.clear(); }, setTimer: c.set, clearTimer: c.clear, now: c.now, makeId: () => `b${batches.length}` });
  const rec: ContinuousRecognizer = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear,
    onText: (text) => { live = text; },
    onFinal: (text) => batcher.addFinal(text),
    onActivity: () => batcher.activity(),
    onError: () => undefined,
    onEnd: () => { ended++; batcher.stop(); },
  });
  return { c, batches, rec, get live() { return live; }, get ended() { return ended; }, sr: () => FakeSR.instances.at(-1)! };
}

test("long utterance with pauses under 60 s grows one transcript and sends once after 60 s quiet", () => {
  const s = setup();
  s.rec.start();
  s.sr().interim("nasi");
  assert.equal(s.live, "nasi");
  s.sr().interim("nasi ayam dua");
  assert.equal(s.live, "nasi ayam dua", "interim replaces, not appends");
  s.sr().final("nasi ayam dua");
  s.sr().end(); // browser ends session after one phrase
  s.c.advance(100); // auto restart
  assert.equal(FakeSR.instances.length, 2);
  assert.ok(s.sr().started);
  s.c.advance(40_000);
  s.sr().interim("es teh");
  assert.equal(s.live, "nasi ayam dua es teh");
  s.sr().final("es teh tiga");
  s.c.advance(59_000);
  s.sr().onerror?.({ error: "no-speech" });
  s.sr().end();
  s.c.advance(100);
  s.sr().interim("terus sayur");
  s.c.advance(59_999);
  assert.equal(s.batches.length, 0, "interim speech also restarts quiet timer");
  s.sr().final("terus sayur asem satu");
  assert.equal(s.live, "nasi ayam dua es teh tiga terus sayur asem satu");
  s.c.advance(59_999);
  assert.equal(s.batches.length, 0);
  s.c.advance(1);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi ayam dua es teh tiga terus sayur asem satu");
  assert.equal(s.live, "", "buffer cleared after send");
  assert.ok(s.rec.active, "still listening after batch");
  s.sr().final("teh manis");
  s.c.advance(60_000);
  assert.equal(s.batches.length, 2);
  assert.equal(s.batches[1].transcript, "teh manis");
  assert.equal(s.ended, 0);
});

test("interim pending when browser ends is kept, not dropped", () => {
  const s = setup();
  s.rec.start();
  s.sr().interim("ayam goreng");
  s.sr().end();
  assert.equal(s.live, "ayam goreng");
  s.c.advance(100);
  s.sr().final("dua");
  s.c.advance(60_000);
  assert.equal(s.batches[0].transcript, "ayam goreng dua");
});

test("repeated cumulative results are not duplicated", () => {
  const s = setup();
  s.rec.start();
  s.sr().final("satu");
  s.sr().final("dua");
  s.sr().onresult?.({ resultIndex: 0, results: s.sr().results });
  assert.equal(s.live, "satu dua");
});

test("stop flushes accumulated text immediately", () => {
  const s = setup();
  s.rec.start();
  s.sr().final("nasi");
  s.sr().interim("telur");
  s.rec.stop();
  assert.equal(s.ended, 1);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi telur");
  assert.equal(FakeSR.instances.length, 1);
});

test("default timers work when invoked as methods (browser Illegal invocation regression)", () => {
  const batcher = new TranscriptBatcher({ onBatch: () => undefined });
  const host = globalThis as unknown as { setTimeout: unknown };
  const original = host.setTimeout;
  host.setTimeout = function (this: unknown, ...args: unknown[]) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return (original as (...a: unknown[]) => unknown)(...args);
  };
  try {
    const fresh = new TranscriptBatcher({ onBatch: () => undefined, quietMs: 1 });
    fresh.addFinal("nasi");
    fresh.dispose();
  } finally { host.setTimeout = original; }
  batcher.dispose();
});
