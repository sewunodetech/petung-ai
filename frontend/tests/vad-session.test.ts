import test from "node:test";
import assert from "node:assert/strict";
import { VadSession } from "../src/lib/vad-session";
import { trimSilentFrames, type VadRecorder } from "../src/lib/vad-recorder";
import { UtteranceQueue } from "../src/lib/utterance-queue";

type Mic = ConstructorParameters<typeof VadRecorder>[0];
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(overrides: Partial<ConstructorParameters<typeof VadSession>[0]> = {}) {
  const mics: Mic[] = [];
  const texts: string[] = [];
  const errors: string[] = [];
  const holds: boolean[] = [];
  const states: boolean[] = [];
  const session = new VadSession({
    continuous: true, noisyMode: false,
    createRecorder: o => {
      mics.push(o);
      return { async start() {}, async stop() {} };
    },
    queue: {
      transcribe: async b => ({ text: await b.text() }),
      onText: t => texts.push(t), onError: m => errors.push(m),
    },
    onFailure: m => errors.push(m), onRecovering: active => states.push(active),
    onHold: h => holds.push(h), onPending() {}, onSingle() {},
    ...overrides,
  });
  return { session, mics, texts, errors, holds, states };
}

test("hold spans speech, upload and final delivery, and releases on discarded noise", async () => {
  const f = fixture();
  await f.session.start();
  const mic = f.mics[0];
  mic.onSpeechStart?.();
  mic.onUtterance(new Blob(["nasi dua"]));
  mic.onSpeechEnd?.();
  assert.ok(f.holds.length && f.holds.every(Boolean));
  await tick();
  assert.deepEqual(f.texts, ["nasi dua"]);
  assert.equal(f.holds.at(-1), false);
  mic.onSpeechStart?.();
  mic.onSpeechEnd?.();
  assert.equal(f.holds.at(-1), false);
  await f.session.stop();
});

test("fallback drains successful results and the final clip emitted by stop", async () => {
  const texts: string[] = [];
  let closed: Promise<void> | undefined;
  let mic!: Mic;
  const f = fixture({
    createRecorder: o => {
      mic = o;
      return { async start() {}, async stop() { await tick(); o.onUtterance(new Blob(["akhir"])); } };
    },
    queue: {
      maxAttempts: 1,
      transcribe: async b => {
        const text = await b.text();
        if (text === "gagal") { await tick(); throw new Error("offline"); }
        return { text };
      },
      onText: t => texts.push(t), onError: () => { closed = f.session.stop(); },
    },
  });
  await f.session.start();
  for (const t of ["gagal", "dua", "rendang"]) mic.onUtterance(new Blob([t]));
  await tick(); await tick();
  assert.ok(closed);
  await closed;
  assert.deepEqual(texts, ["dua", "rendang", "akhir"]);
  mic.onUtterance(new Blob(["stale"]));
  await tick();
  assert.equal(texts.length, 3);
});

test("capture restarts twice, ignores stale callbacks and surfaces persistent failure", async () => {
  const f = fixture();
  await f.session.start();
  for (let i = 0; i < 3; i++) {
    f.mics[i].onCaptureError?.("mic mati");
    await tick();
  }
  assert.deepEqual(f.states, [true, false, true, false]);
  assert.deepEqual(f.errors, ["mic mati"]);
  f.mics[0].onUtterance(new Blob(["stale"]));
  await f.session.stop();
  assert.deepEqual(f.texts, []);
});

test("a timed out first clip releases later results in recording order", async () => {
  const events: string[] = [];
  const q = new UtteranceQueue({
    deadlineMs: 50,
    transcribe: async (audio, signal) => {
      const text = await audio.text();
      if (text === "slow") await new Promise<void>((_, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return { text };
    },
    onText: t => events.push(t), onError: (_, code) => events.push(String(code)),
  });
  const guard = setTimeout(() => {}, 1000);
  try {
    for (const t of ["slow", "nasi", "dua"]) void q.push(new Blob([t]));
    await q.drain();
    assert.deepEqual(events, ["504", "nasi", "dua"]);
    assert.equal(q.size, 0);
  } finally { clearTimeout(guard); }
});

test("only silent outer frames are trimmed, preserving quiet sounds and inner gaps", () => {
  const silence = new Float32Array(800);
  const quiet = new Float32Array(800);
  quiet[790] = 0.001;
  const speech = new Float32Array(800).fill(0.1);
  assert.deepEqual(trimSilentFrames([silence, quiet, silence, speech, silence]), [quiet, silence, speech]);
  assert.deepEqual(trimSilentFrames([silence]), []);
});

test("stop during microphone startup releases the late stream exactly once", async () => {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  let stops = 0;
  const f = fixture({
    createRecorder: () => ({ start: () => ready, async stop() { stops++; } }),
  });
  const start = f.session.start();
  const stop = f.session.stop();
  assert.equal(stop, f.session.stop());
  release();
  await Promise.all([start, stop]);
  assert.equal(stops, 1);
});

test("mic interruption marks the current batch before cleanup, once per interrupted capture", async () => {
  const events: string[] = [];
  const f = fixture({
    queue: {
      transcribe: async () => ({ text: "nasi rendang" }),
      onText: t => events.push(t), onError: assert.fail,
      onMissingClip: () => events.push("missing"),
    },
  });
  await f.session.start();
  const mic = f.mics[0];
  mic.onSpeechStart?.();
  mic.onCaptureGap?.();
  mic.onUtterance(new Blob(["nasi rendang"]));
  mic.onSpeechEnd?.();
  mic.onCaptureError?.("interrupted");
  await tick();
  assert.deepEqual(events, ["missing", "nasi rendang"]);
  f.mics[1].onCaptureError?.("stall");
  await tick();
  await f.session.stop();
  assert.deepEqual(events, ["missing", "nasi rendang", "missing"]);
});

test("older browser without static AbortSignal helpers can transcribe and drain", async () => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
  const timeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout")!;
  try {
    Object.defineProperty(AbortSignal, "any", { value: undefined });
    Object.defineProperty(AbortSignal, "timeout", { value: undefined });
    const f = fixture();
    await f.session.start();
    for (const text of ["nasi", "tiga"]) f.mics[0].onUtterance(new Blob([text]));
    await f.session.stop();
    assert.deepEqual(f.texts, ["nasi", "tiga"]);
    assert.equal(f.holds.at(-1), false);
  } finally {
    Object.defineProperty(AbortSignal, "any", any);
    Object.defineProperty(AbortSignal, "timeout", timeout);
  }
});
