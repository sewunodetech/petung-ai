import assert from "node:assert/strict";
import test from "node:test";
import { ABORT_RELEASE_MS, ContinuousRecognizer, type SR, type SREvent } from "../src/lib/continuous-recognition";
import { QUIET_MS, TranscriptBatcher, type TranscriptBatch } from "../src/lib/transcript-batcher";

class FakeSR implements SR {
  static instances: FakeSR[] = [];
  lang = ""; continuous = false; interimResults = false;
  onresult: ((event: SREvent) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onstart: (() => void) | null = null;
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

/** Manual clock so quiet windows and the watchdog are deterministic. */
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

function setup(opts?: { quietMs?: number }) {
  FakeSR.instances = [];
  const c = clock();
  const batches: TranscriptBatch[] = [];
  let live = "";
  let ended = 0;
  const batcher = new TranscriptBatcher({ onBatch: (b) => { batches.push(b); rec.clear(); }, quietMs: opts?.quietMs, setTimer: c.set, clearTimer: c.clear, now: c.now, makeId: () => `b${batches.length}` });
  const rec: ContinuousRecognizer = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: (text) => { live = text; },
    onFinal: (text, recovered) => recovered ? batcher.addRecovered(text) : batcher.addFinal(text),
    onActivity: () => batcher.activity(),
    onError: () => undefined,
    onEnd: () => { ended++; batcher.stop(); },
  });
  return { c, batches, rec, get live() { return live; }, get ended() { return ended; }, sr: () => FakeSR.instances.at(-1)! };
}

test("quiet window is 4 s", () => assert.equal(QUIET_MS, 4_000));

test("long utterance with pauses under 4 s grows one transcript and sends once after 4 s quiet", () => {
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
  s.c.advance(2_500);
  s.sr().interim("es teh");
  assert.equal(s.live, "nasi ayam dua es teh");
  s.sr().final("es teh tiga");
  s.c.advance(2_800);
  s.sr().onerror?.({ error: "no-speech" });
  s.sr().end();
  s.c.advance(100);
  s.sr().interim("terus sayur");     // 2.9 s after the last final
  s.c.advance(2_800);                // 5.7 s after that final: would have flushed without the interim reset
  assert.equal(s.batches.length, 0, "interim speech also restarts quiet timer");
  s.sr().final("terus sayur asem satu");
  assert.equal(s.live, "nasi ayam dua es teh tiga terus sayur asem satu");
  s.c.advance(QUIET_MS - 1);
  assert.equal(s.batches.length, 0);
  s.c.advance(1);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi ayam dua es teh tiga terus sayur asem satu");
  assert.equal(s.live, "", "buffer cleared after send");
  assert.ok(s.rec.active, "still listening after batch");
  s.sr().final("teh manis");
  s.c.advance(QUIET_MS);
  assert.equal(s.batches.length, 2);
  assert.equal(s.batches[1].transcript, "teh manis");
  assert.equal(s.ended, 0);
});

test("watchdog restart neither resets the quiet timer nor flushes early", () => {
  const quietMs = 10_000;
  const s = setup({ quietMs });
  s.rec.start();
  s.sr().final("nasi dua");          // t=0: quiet deadline t=10s
  s.sr().interim("es teh");          // still t=0
  const stalled = s.sr();
  s.c.advance(8_000);                // watchdog fires (8 s, checked every 2 s) and promotes "es teh"
  assert.equal(s.batches.length, 0);
  s.c.advance(ABORT_RELEASE_MS);     // new session opens after the mic release pause
  assert.notEqual(s.sr(), stalled, "watchdog replaced the stalled session");
  assert.ok(s.rec.stats.watchdogs >= 1);
  assert.equal(s.batches.length, 0, "watchdog must not flush");
  s.sr().onstart?.();                // lifecycle events are not speech
  s.sr().onsoundstart?.();
  s.c.advance(quietMs - 8_000 - ABORT_RELEASE_MS - 1);
  assert.equal(s.batches.length, 0);
  s.c.advance(1);                    // original deadline, not pushed back by the restart
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi dua es teh");
});

test("silence with repeated watchdog restarts sends nothing", () => {
  const s = setup();
  s.rec.start();
  s.c.advance(60_000);
  assert.ok(s.rec.stats.watchdogs >= 1);
  assert.equal(s.batches.length, 0);
  assert.ok(s.rec.active);
});

test("interim pending when browser ends is kept, not dropped", () => {
  const s = setup();
  s.rec.start();
  s.sr().interim("ayam goreng");
  s.sr().end();
  assert.equal(s.live, "ayam goreng");
  s.c.advance(100);
  s.sr().final("dua");
  s.c.advance(QUIET_MS);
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

function robust(watchdogMs = 8000) {
  FakeSR.instances = [];
  const c = clock();
  let live = ""; let ended = 0; const errors: string[] = []; const log: string[] = [];
  const rec = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now, watchdogMs,
    onText: (text) => { live = text; }, onFinal: () => undefined, onActivity: () => undefined,
    onError: (m) => errors.push(m), onEnd: () => { ended++; }, onDebug: (e) => log.push(e),
  });
  return { c, rec, errors, log, get live() { return live; }, get ended() { return ended; }, sr: () => FakeSR.instances.at(-1)! };
}

test("network/audio errors retry with backoff forever while listening", () => {
  const s = robust();
  s.rec.start();
  for (let i = 0; i < 12; i++) {
    s.sr().onerror?.({ error: i % 2 ? "network" : "audio-capture" });
    s.sr().end();
    s.c.advance(3000);
  }
  assert.equal(FakeSR.instances.length, 13);
  assert.ok(s.sr().started);
  assert.equal(s.ended, 0);
  assert.equal(s.errors.length, 12);
  assert.ok(s.errors.some((message) => message.includes("gagal terhubung")));
  assert.ok(s.errors.some((message) => message.includes("menangkap audio")));
  s.sr().final("masih jalan");
  assert.equal(s.live, "masih jalan");
});

test("start() throwing InvalidStateError keeps retrying", () => {
  const s = robust();
  let throws = 7;
  const orig = FakeSR.prototype.start;
  FakeSR.prototype.start = function (this: FakeSR) {
    if (throws-- > 0) { const e = new Error("already started"); e.name = "InvalidStateError"; throw e; }
    orig.call(this);
  };
  try {
    s.rec.start();
    s.c.advance(30_000);
    assert.ok(s.sr().started);
    assert.equal(s.ended, 0);
    assert.ok(s.log.some((line) => line.includes("InvalidStateError")));
  } finally { FakeSR.prototype.start = orig; }
});

test("permission denial is the only fatal error", () => {
  const s = robust();
  s.rec.start();
  s.sr().onerror?.({ error: "not-allowed" });
  s.sr().end();
  s.c.advance(10_000);
  assert.equal(FakeSR.instances.length, 1);
  assert.equal(s.ended, 1);
  assert.equal(s.errors.length, 1);
});

test("watchdog replaces a session that stalls without onend after a few sentences", () => {
  const s = robust();
  s.rec.start();
  s.sr().final("kalimat satu");
  s.sr().final("kalimat dua");
  s.sr().interim("kalimat tiga");
  const stalled = s.sr();
  s.c.advance(10_000); // no events, no onend: Android freeze
  assert.equal(FakeSR.instances.length, 2);
  assert.notEqual(s.sr(), stalled);
  assert.ok(s.sr().started);
  assert.equal(s.live, "kalimat satu kalimat dua kalimat tiga");
  stalled.final("telat"); // late events from the dead session are ignored
  s.sr().final("kalimat empat");
  assert.equal(s.live, "kalimat satu kalimat dua kalimat tiga kalimat empat");
  assert.equal(s.rec.stats.watchdogs, 1);
});

test("watchdog leaves a live session alone while results keep coming", () => {
  const s = robust();
  s.rec.start();
  for (let i = 0; i < 10; i++) { s.c.advance(5000); s.sr().interim(`kata ${i}`); }
  assert.equal(FakeSR.instances.length, 1);
});

test("finals are read even when resultIndex skips past them", () => {
  const s = robust();
  s.rec.start();
  const sr = s.sr();
  sr.results.push({ isFinal: true, 0: { transcript: "satu" } }, { isFinal: true, 0: { transcript: "dua" } }, { isFinal: false, 0: { transcript: "tig" } });
  sr.onresult?.({ resultIndex: 2, results: sr.results });
  assert.equal(s.live, "satu dua tig");
  sr.onresult?.({ resultIndex: 0, results: sr.results });
  assert.equal(s.live, "satu dua tig");
});

test("watchdog-recovered interim is not duplicated when the browser re-sends it as final", () => {
  const quietMs = 10_000;
  const s = setup({ quietMs });
  s.rec.start();
  s.sr().final("nasi ayam dua es teh tiga");
  s.sr().interim("terus sayur");     // unfinished phrase
  s.c.advance(9_000);                // artificial silence > 8 s: watchdog recovers "terus sayur"
  assert.ok(s.rec.stats.watchdogs >= 1);
  assert.equal(s.live, "nasi ayam dua es teh tiga terus sayur");
  s.sr().interim("terus sayur asem"); // new session repeats the phrase
  assert.equal(s.live, "nasi ayam dua es teh tiga terus sayur asem");
  s.sr().final("Terus sayur asem satu.");
  assert.equal(s.live, "nasi ayam dua es teh tiga terus sayur asem satu.");
  s.sr().final("kerupuk dua");        // later finals unaffected
  s.c.advance(quietMs);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi ayam dua es teh tiga terus sayur asem satu. kerupuk dua");
});

test("exact repeat of recovered phrase is dropped; unrelated finals are kept", async () => {
  const { stripRecoveredOverlap } = await import("../src/lib/continuous-recognition");
  assert.equal(stripRecoveredOverlap("terus sayur", "terus sayur"), "");
  assert.equal(stripRecoveredOverlap("es teh tiga terus sayur", "sayur asem"), "sayur asem", "one-word overlap of a longer phrase is coincidence");
  assert.equal(stripRecoveredOverlap("tiga terus sayur", "terus sayur asem"), "asem");
  assert.equal(stripRecoveredOverlap("nasi", "nasi dua"), "dua");
  assert.equal(stripRecoveredOverlap("nasi dua", "es teh"), "es teh");
});

test("permission error finishes immediately even when the browser never emits onend", () => {
  const s = robust();
  s.rec.start();
  s.sr().onerror?.({ error: "not-allowed" });
  assert.equal(s.rec.active, false);
  assert.equal(s.ended, 1);
  s.c.advance(20_000);
  assert.equal(FakeSR.instances.length, 1);
});

test("sound events cannot conceal a session that has stopped producing transcripts", () => {
  const s = robust();
  s.rec.start();
  s.sr().final("nasi dua");
  const stalled = s.sr();
  for (let i = 0; i < 5; i++) {
    stalled.onsoundstart?.();
    s.c.advance(2000);
  }
  assert.equal(s.sr(), stalled, "finished speech + silence is not a stall");
  for (let i = 0; i < 20; i++) {
    stalled.onsoundstart?.();
    s.c.advance(2000);
  }
  assert.notEqual(s.sr(), stalled, "idle safety restart after 45 s without text");
  assert.ok(s.sr().started);
  s.sr().final("rendang satu");
  assert.equal(s.live, "nasi dua rendang satu");
  s.rec.dispose();
});

test("repeated unchanged results cannot keep a frozen recognizer alive forever", () => {
  const s = robust();
  s.rec.start();
  s.sr().interim("nasi dua");
  const stalled = s.sr();
  for (let i = 0; i < 5; i++) {
    stalled.onresult?.({ resultIndex: 0, results: stalled.results });
    s.c.advance(2000);
  }
  assert.notEqual(s.sr(), stalled);
  assert.equal(s.live, "nasi dua");
  s.rec.dispose();
});

test("recoverable errors restart promptly without waiting for a missing onend", () => {
  const s = robust();
  s.rec.start();
  const stalled = s.sr();
  stalled.onerror?.({ error: "network" });
  s.c.advance(300);
  assert.notEqual(s.sr(), stalled);
  assert.ok(s.sr().started);
  assert.equal(s.ended, 0);
  s.rec.dispose();
});

test("recognition accepts new speech while an earlier batch LLM promise is unresolved", async () => {
  FakeSR.instances = [];
  const c = clock();
  const batches: TranscriptBatch[] = [];
  let release!: () => void;
  let resolved = false;
  const llm = new Promise<void>((resolve) => { release = resolve; }).then(() => { resolved = true; });
  const batcher = new TranscriptBatcher({
    onBatch: (batch) => { batches.push(batch); rec.clear(); void llm; },
    setTimer: c.set, clearTimer: c.clear, now: c.now,
  });
  let live = "";
  const rec = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: (text) => { live = text; }, onFinal: (text) => batcher.addFinal(text),
    onActivity: () => batcher.activity(), onError: () => undefined, onEnd: () => batcher.stop(),
  });
  rec.start();
  FakeSR.instances.at(-1)!.final("nasi dua");
  c.advance(60_000);
  assert.equal(batches.length, 1);
  assert.equal(resolved, false);
  FakeSR.instances.at(-1)!.interim("rendang");
  assert.equal(live, "rendang");
  FakeSR.instances.at(-1)!.final("rendang satu");
  assert.equal(live, "rendang satu");
  c.advance(60_000);
  assert.deepEqual(batches.map((batch) => batch.transcript), ["nasi dua", "rendang satu"]);
  assert.equal(resolved, false);
  rec.dispose();
  batcher.dispose();
  release();
  await llm;
});

test("recovery state reflects engine lifecycle and stop cancels a pending restart", () => {
  FakeSR.instances = [];
  const c = clock();
  const states: string[] = [];
  const rec = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: () => undefined, onFinal: () => undefined, onActivity: () => undefined,
    onError: () => undefined, onEnd: () => undefined, onState: (state) => states.push(state),
  });
  rec.start();
  (FakeSR.instances.at(-1)! as SR).onstart?.();
  FakeSR.instances.at(-1)!.onerror?.({ error: "network" });
  assert.deepEqual(states, ["starting", "waiting", "recovering"]);
  rec.stop();
  c.advance(20_000);
  assert.equal(FakeSR.instances.length, 1);
  assert.equal(states.at(-1), "stopped");
  assert.equal(rec.active, false);
});

test("constructor failure recovers and permission exceptions stop instead of retrying forever", () => {
  const s = robust();
  const original = FakeSR.prototype.start;
  FakeSR.prototype.start = () => { const error = new Error("blocked"); error.name = "NotAllowedError"; throw error; };
  try {
    s.rec.start();
    s.c.advance(20_000);
    assert.equal(FakeSR.instances.length, 1);
    assert.equal(s.rec.active, false);
    assert.equal(s.errors.length, 1);
  } finally { FakeSR.prototype.start = original; }

  let attempts = 0;
  class RecoveringCtor extends FakeSR {
    constructor() {
      if (++attempts === 1) throw new Error("temporary initialization error");
      super();
    }
  }
  const c = clock();
  let ended = 0;
  const rec = new ContinuousRecognizer({
    Ctor: RecoveringCtor, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: () => undefined, onFinal: () => undefined, onActivity: () => undefined,
    onError: () => undefined, onEnd: () => { ended++; },
  });
  assert.doesNotThrow(() => rec.start());
  c.advance(300);
  assert.equal(attempts, 2);
  assert.equal(ended, 0);
  assert.ok(FakeSR.instances.at(-1)!.started);
  rec.dispose();
});

test("a slow first transcription can finish without being aborted by the watchdog", () => {
  FakeSR.instances = [];
  const c = clock();
  let live = "";
  class SlowFirstResult extends FakeSR {
    start() {
      super.start();
      this.onstart?.();
      c.set(() => { if (this.started) this.final("nasi dua"); }, 12_000);
    }
  }
  const rec = new ContinuousRecognizer({
    Ctor: SlowFirstResult, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: (text) => { live = text; }, onFinal: () => undefined, onActivity: () => undefined,
    onError: () => undefined, onEnd: () => undefined,
  });
  rec.start();
  c.advance(13_000);
  assert.equal(live, "nasi dua", "startup restarts must not prevent the recognition service from returning its first result");
  assert.equal(FakeSR.instances.length, 1);
  rec.dispose();
});

test("iOS profile uses per-phrase browser sessions while capture keeps restarting", async () => {
  const { recognitionPlatformOptions } = await import("../src/lib/continuous-recognition");
  const profile = recognitionPlatformOptions({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1", platform: "iPhone", maxTouchPoints: 5 });
  assert.equal(profile.sessionContinuous, false);
  assert.equal(profile.restartDelayMs, 500);
  assert.equal(recognitionPlatformOptions({ userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15", platform: "MacIntel", maxTouchPoints: 5 }).sessionContinuous, false);
  assert.deepEqual(recognitionPlatformOptions({ userAgent: "Mozilla/5.0 (Linux; Android) Chrome", platform: "Linux", maxTouchPoints: 5 }), {});
  FakeSR.instances = [];
  const c = clock();
  let live = "";
  let ended = 0;
  const rec = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, ...profile, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: (text) => { live = text; }, onFinal: () => undefined, onActivity: () => undefined,
    onError: () => undefined, onEnd: () => { ended++; },
  });
  rec.start();
  assert.equal(FakeSR.instances[0].continuous, false);
  FakeSR.instances[0].final("nasi dua");
  c.advance(12_000);
  assert.equal(FakeSR.instances.length, 1, "iOS must not be interrupted every eight seconds");
  FakeSR.instances[0].end();
  c.advance(499);
  assert.equal(FakeSR.instances.length, 1);
  c.advance(1);
  FakeSR.instances[1].final("rendang satu");
  assert.equal(live, "nasi dua rendang satu");
  assert.equal(ended, 0);
  const second = FakeSR.instances[1];
  second.onerror?.({ error: "network" });
  c.advance(499);
  assert.equal(FakeSR.instances.length, 2, "recoverable iOS errors must respect the platform restart delay");
  c.advance(1);
  assert.equal(FakeSR.instances.length, 3);
  rec.dispose();
});

test("mic opening events alone do not claim a transcript has been recognized", () => {
  FakeSR.instances = [];
  const c = clock();
  const states: string[] = [];
  const rec = new ContinuousRecognizer({
    Ctor: FakeSR, continuous: true, setTimer: c.set, clearTimer: c.clear, now: c.now,
    onText: () => undefined, onFinal: () => undefined, onActivity: () => undefined,
    onError: () => undefined, onEnd: () => undefined, onState: (state) => states.push(state),
  });
  rec.start();
  FakeSR.instances[0].onstart?.();
  FakeSR.instances[0].onsoundstart?.();
  assert.deepEqual(states, ["starting", "waiting"]);
  FakeSR.instances[0].interim("nasi");
  assert.equal(states.at(-1), "listening");
  rec.dispose();
});

test("capture continues across 3 consecutive speech -> 10 s quiet -> flush cycles", () => {
  const s = setup();
  s.rec.start();
  const first = s.sr();
  const phrases = [["nasi putih dua", "es teh satu"], ["rendang satu", "kerupuk dua"], ["ayam pop satu", "es teh dua"]];
  phrases.forEach(([a, b], i) => {
    s.sr().interim(a);
    s.sr().final(a);
    s.c.advance(1_000);
    s.sr().final(b);
    assert.equal(s.live, `${a} ${b}`, `cycle ${i + 1}: live text before flush`);
    s.c.advance(QUIET_MS);
    assert.equal(s.batches.length, i + 1, `cycle ${i + 1}: flushed once`);
    assert.equal(s.batches[i].transcript, `${a} ${b}`);
    assert.equal(s.live, "", "buffer cleared after flush");
    assert.ok(s.rec.active, `cycle ${i + 1}: still listening`);
    assert.ok(s.sr().started, `cycle ${i + 1}: a session is running`);
  });
  assert.equal(s.sr(), first, "silence before a flush never aborts a healthy session");
  assert.equal(s.rec.stats.watchdogs, 0);
  s.sr().interim("teh manis");
  assert.equal(s.live, "teh manis", "new speech appears after the third flush");
  s.sr().final("teh manis satu");
  s.c.advance(QUIET_MS);
  assert.equal(s.batches.length, 4);
  assert.equal(s.ended, 0);
});

test("browser-ended sessions between flushes restart and keep capturing", () => {
  const s = setup();
  s.rec.start();
  for (let i = 0; i < 3; i++) {
    s.sr().final(`pesanan ${i}`);
    s.c.advance(5_000);
    s.sr().onerror?.({ error: "no-speech" });
    s.sr().end();
    s.c.advance(QUIET_MS);
    assert.equal(s.batches.length, i + 1);
    assert.ok(s.sr().started, `cycle ${i + 1}: restarted session is live`);
  }
  s.sr().final("lagi");
  assert.equal(s.live, "lagi");
});

test("sessionFinalWords collapses Android cumulative and repeated finals", async () => {
  const { sessionFinalWords } = await import("../src/lib/continuous-recognition");
  const f = (...t: string[]) => t.map((x) => ({ isFinal: true, 0: { transcript: x } }));
  const j = (r: ReturnType<typeof f>) => sessionFinalWords(r).join(" ");
  assert.equal(j(f("nasi", "nasi dua", "nasi dua es teh")), "nasi dua es teh", "cumulative finals");
  assert.equal(j(f("nasi dua", "nasi dua")), "nasi dua", "same final at two indexes");
  assert.equal(j(f("nasi dua", "es teh", "es teh")), "nasi dua es teh");
  assert.equal(j(f("nasi dua", "es teh tiga")), "nasi dua es teh tiga", "normal desktop finals");
  assert.equal(j(f("Nasi dua.", "nasi dua es teh")), "nasi dua es teh", "case/punctuation-insensitive");
});

function androidSetup() {
  const s = setup();
  s.rec.start();
  const sr = s.sr();
  /** Emit a raw Android-style event: full list with chosen resultIndex. */
  const emit = (list: Array<[string, boolean]>, resultIndex = list.length - 1) => {
    sr.results = list.map(([t, f]) => ({ isFinal: f, 0: { transcript: t } }));
    sr.onresult?.({ resultIndex, results: sr.results });
  };
  return { s, emit };
}

test("Android cumulative finals and re-sent results do not double live text or the batch", () => {
  const { s, emit } = androidSetup();
  emit([["nasi", false]]);
  assert.equal(s.live, "nasi");
  emit([["nasi", true]]);
  emit([["nasi", true], ["nasi dua", false]]);
  assert.equal(s.live, "nasi dua", "cumulative interim shows only the new part");
  emit([["nasi", true], ["nasi dua", true]]);
  emit([["nasi", true], ["nasi dua", true], ["nasi dua", true]], 0); // same final again, odd resultIndex
  emit([["nasi", true], ["nasi dua", true], ["nasi dua es teh tiga", false]]);
  assert.equal(s.live, "nasi dua es teh tiga");
  emit([["nasi", true], ["nasi dua", true], ["nasi dua es teh tiga", true]]);
  emit([["nasi", true], ["nasi dua", true], ["nasi dua es teh tiga", true]]); // whole list re-sent
  assert.equal(s.live, "nasi dua es teh tiga");
  s.c.advance(QUIET_MS);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].transcript, "nasi dua es teh tiga", "AI batch text is not doubled");
});

test("Android non-cumulative finals re-sent in every event are appended once", () => {
  const { s, emit } = androidSetup();
  emit([["rendang satu", true]]);
  emit([["rendang satu", true], ["kerupuk", false]]);
  emit([["rendang satu", true], ["kerupuk dua", true]]);
  emit([["rendang satu", true], ["kerupuk dua", true]], 0);
  emit([["rendang satu", true], ["kerupuk dua", true], ["kerupuk dua", true]]);
  assert.equal(s.live, "rendang satu kerupuk dua");
  s.c.advance(QUIET_MS);
  assert.equal(s.batches[0].transcript, "rendang satu kerupuk dua");
});

test("after a flush and a session restart, cumulative finals still start fresh without doubling", () => {
  const { s, emit } = androidSetup();
  emit([["es teh", true], ["es teh dua", true]]);
  s.c.advance(QUIET_MS);
  assert.equal(s.batches[0].transcript, "es teh dua");
  emit([["es teh", true], ["es teh dua", true], ["ayam", true]]); // old finals still in the list
  assert.equal(s.live, "ayam");
  s.sr().end();
  s.c.advance(500);
  s.sr().final("ayam pop");
  s.sr().final("ayam pop satu");
  s.c.advance(QUIET_MS);
  // "ayam" was its own utterance; the new session's cumulative finals collapse to "ayam pop satu".
  assert.equal(s.batches[1].transcript, "ayam ayam pop satu");
});

test("manual commit of an interim is not repeated by the browser's final event", () => {
  const s = robust();
  s.rec.start();
  s.sr().interim("nasi dua");
  s.rec.commitInterim();
  assert.equal(s.live, "nasi dua");
  s.rec.clear();
  s.sr().final("nasi dua");
  assert.equal(s.live, "");
  s.sr().final("es teh");
  assert.equal(s.live, "es teh");
  s.rec.dispose();
});
