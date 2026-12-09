import assert from "node:assert/strict";
import test from "node:test";
import { rms, VadSegmenter, type VadEvent } from "../src/lib/vad.ts";
import { UtteranceQueue } from "../src/lib/utterance-queue.ts";
import { QUIET_MS, TranscriptBatcher } from "../src/lib/transcript-batcher.ts";
import { liveApi, transcribeUrl } from "../src/lib/api/live.ts";
import { encodeWavBytes, pickRecorderMime } from "../src/lib/vad-recorder.ts";

const FRAME = 50;

/** Feeds `ms` of frames at a constant level starting at `t`; returns events and end time. */
function feed(vad: VadSegmenter, t: number, ms: number, level: number, out: VadEvent[]) {
  for (let at = t; at < t + ms; at += FRAME) {
    const event = vad.push(level, at);
    if (event) out.push(event);
  }
  return t + ms;
}

test("rms of a constant signal is its magnitude", () => {
  assert.equal(rms([0.5, -0.5, 0.5, -0.5]), 0.5);
  assert.equal(rms([]), 0);
});

test("VAD cuts an utterance only after 1.2 s of silence", () => {
  const vad = new VadSegmenter();
  const events: VadEvent[] = [];
  let t = feed(vad, 0, 500, 0.001, events);
  t = feed(vad, t, 1000, 0.1, events);
  t = feed(vad, t, 1100, 0.001, events);
  assert.deepEqual(events.map((e) => e.type), ["speech-start"]);
  feed(vad, t, 200, 0.001, events);
  assert.deepEqual(events.map((e) => e.type), ["speech-start", "utterance-end"]);
});

test("short pauses inside a sentence do not split it", () => {
  const vad = new VadSegmenter();
  const events: VadEvent[] = [];
  let t = 0;
  for (let i = 0; i < 4; i++) {
    t = feed(vad, t, 600, 0.1, events);
    t = feed(vad, t, 700, 0.001, events);
  }
  feed(vad, t, 1500, 0.001, events);
  assert.deepEqual(events.map((e) => e.type), ["speech-start", "utterance-end"]);
});

test("clicks shorter than minSpeechMs are discarded as noise", () => {
  const vad = new VadSegmenter();
  const events: VadEvent[] = [];
  let t = feed(vad, 0, 100, 0.2, events);
  feed(vad, t, 1500, 0.001, events);
  assert.deepEqual(events.map((e) => e.type), ["speech-start", "noise-discarded"]);
});

test("two utterances separated by silence give two segments", () => {
  const vad = new VadSegmenter();
  const events: VadEvent[] = [];
  let t = feed(vad, 0, 800, 0.1, events);
  t = feed(vad, t, 1500, 0.001, events);
  t = feed(vad, t, 800, 0.1, events);
  feed(vad, t, 1500, 0.001, events);
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 2);
});

test("continuous speech is force-cut at maxUtteranceMs", () => {
  const vad = new VadSegmenter({ maxUtteranceMs: 3000 });
  const events: VadEvent[] = [];
  feed(vad, 0, 3500, 0.1, events);
  const end = events.find((e) => e.type === "utterance-end");
  assert.ok(end && end.type === "utterance-end" && end.forced);
});

test("transcribe URL gets https:// when the scheme is missing", () => {
  assert.equal(transcribeUrl("trs.zeroman.my.id/v1/transcribe"), "https://trs.zeroman.my.id/v1/transcribe");
  assert.equal(transcribeUrl("http://localhost:8080/v1/transcribe"), "http://localhost:8080/v1/transcribe");
  assert.equal(transcribeUrl("  "), "");
  assert.equal(transcribeUrl(undefined), "");
});

test("recorder mime prefers webm/opus and falls back to mp4 for Safari", () => {
  assert.equal(pickRecorderMime((t) => t.startsWith("audio/webm")), "audio/webm;codecs=opus");
  assert.equal(pickRecorderMime((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickRecorderMime(() => false), "");
});

function mockFetch(responses: Array<() => Response>) {
  const calls: Array<{ url: string; name: string | null }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const file = (init?.body as FormData).get("audio") as File;
    calls.push({ url: String(url), name: file?.name ?? null });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const ok = (text: string) => () => new Response(JSON.stringify({ text, language: "id-ID", provider: "groq" }), { status: 200, headers: { "Content-Type": "application/json" } });
const fail = () => new Response(JSON.stringify({ error: "busy" }), { status: 503 });

test("VAD utterances → transcribe → batcher flushes once after 10 s quiet and keeps capturing", async () => {
  process.env.NEXT_PUBLIC_TRANSCRIBE_URL = "trs.example.test/v1/transcribe";
  const fetchMock = mockFetch([ok("nasi dua"), fail, ok("rendang satu"), ok("es teh satu")]);
  const timers: Array<{ at: number; cb: () => void; id: number }> = [];
  let now = 0;
  let nextId = 1;
  const batches: string[] = [];
  const batcher = new TranscriptBatcher({
    onBatch: (b) => batches.push(b.transcript),
    now: () => now,
    setTimer: (cb, delay) => { const id = nextId++; timers.push({ at: now + delay, cb, id }); return id as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: (id) => { const i = timers.findIndex((t) => t.id === (id as unknown as number)); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = (ms: number) => {
    now += ms;
    for (let due = timers.filter((t) => t.at <= now); due.length; due = timers.filter((t) => t.at <= now)) {
      const t = due[0];
      timers.splice(timers.indexOf(t), 1);
      t.cb();
    }
  };
  const errors: string[] = [];
  const latencies: number[] = [];
  const queue = new UtteranceQueue({
    transcribe: (audio) => liveApi.transcribe(audio),
    onText: (text, r) => { latencies.push(r.attempts); batcher.addFinal(text); },
    onError: (m) => errors.push(m),
    wait: async () => undefined,
  });
  const audio = () => new Blob([new Uint8Array(100)], { type: "audio/mp4" });

  batcher.activity();
  await queue.push(audio());
  batcher.activity();
  await queue.push(audio()); // first try 503, retried once
  advance(QUIET_MS - 1);
  assert.deepEqual(batches, []);
  advance(1);
  assert.deepEqual(batches, ["nasi dua rendang satu"]);
  advance(30_000);
  assert.equal(batches.length, 1, "no duplicate flush while idle");

  batcher.activity();
  await queue.push(audio());
  advance(10_000);
  assert.deepEqual(batches, ["nasi dua rendang satu", "es teh satu"]);
  assert.deepEqual(errors, []);
  assert.deepEqual(latencies, [1, 2, 1]);
  assert.equal(fetchMock.calls[0].url, "/api/v1/transcribe");
  assert.equal(fetchMock.calls[0].name, "audio.m4a");
  fetchMock.restore();
});

test("upload failing twice reports one error and later utterances still go through", async () => {
  process.env.NEXT_PUBLIC_TRANSCRIBE_URL = "https://trs.example.test/v1/transcribe";
  const fetchMock = mockFetch([fail, fail, ok("ayam pop satu")]);
  const errors: string[] = [];
  const texts: string[] = [];
  const queue = new UtteranceQueue({
    concurrency: 1,
    transcribe: (audio) => liveApi.transcribe(audio),
    onText: (t) => texts.push(t),
    onError: (m) => errors.push(m),
    wait: async () => undefined,
  });
  void queue.push(new Blob([new Uint8Array(10)], { type: "audio/webm" }));
  void queue.push(new Blob([new Uint8Array(10)], { type: "audio/webm" }));
  await queue.drain();
  assert.equal(errors.length, 1);
  assert.deepEqual(texts, ["ayam pop satu"]);
  assert.equal(fetchMock.calls.length, 3);
  assert.equal(fetchMock.calls[0].name, "audio.webm");
  fetchMock.restore();
});

test("three uploads run concurrently but texts arrive in recording order", async () => {
  const resolvers: Array<(text: string) => void> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const texts: string[] = [];
  const queue = new UtteranceQueue({
    concurrency: 3,
    transcribe: () => new Promise((resolve) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      resolvers.push((text) => { inFlight--; resolve({ text }); });
    }),
    onText: (t) => texts.push(t),
    onError: () => assert.fail("no error"),
  });
  for (let i = 0; i < 4; i++) void queue.push(new Blob([new Uint8Array(4)]));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(resolvers.length, 3, "fourth waits for a slot");
  resolvers[2]("tiga");
  resolvers[1]("dua");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(texts, [], "later results wait for the first");
  resolvers[0]("satu");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(resolvers.length, 4);
  resolvers[3]("empat");
  await queue.drain();
  assert.deepEqual(texts, ["satu", "dua", "tiga", "empat"]);
  assert.equal(maxInFlight, 3);
});

test("429 shows a notice and retries once after Retry-After", async () => {
  const fetchMock = mockFetch([
    () => new Response(JSON.stringify({ error: "limit" }), { status: 429, headers: { "retry-after": "3" } }),
    ok("nasi satu"),
  ]);
  const waits: number[] = [];
  const notices: string[] = [];
  const texts: string[] = [];
  const queue = new UtteranceQueue({
    transcribe: (audio) => liveApi.transcribe(audio),
    onText: (t) => texts.push(t),
    onError: () => assert.fail("no error"),
    onNotice: (m) => notices.push(m),
    wait: async (ms) => { waits.push(ms); },
  });
  await queue.push(new Blob([new Uint8Array(10)], { type: "audio/webm" }));
  assert.deepEqual(waits, [3000]);
  assert.equal(notices.length, 1);
  assert.deepEqual(texts, ["nasi satu"]);
  fetchMock.restore();
});

test("queue delivers each utterance once and drops an identical re-sent result", async () => {
  let clock = 0;
  const texts: string[] = [];
  const events: string[] = [];
  const results = ["nasi dua", "nasi dua", "rendang satu", "nasi dua"];
  const queue = new UtteranceQueue({
    transcribe: async () => ({ text: results.shift()!, provider: "groq" }),
    onText: (t) => texts.push(t),
    onError: () => undefined,
    onDebug: (e) => events.push(e),
    now: () => clock,
  });
  const blob = () => new Blob([new Uint8Array(10)], { type: "audio/webm" });
  void queue.push(blob());
  void queue.push(blob());
  void queue.push(blob());
  await queue.drain();
  clock = 10_000;
  await queue.push(blob());
  assert.deepEqual(texts, ["nasi dua", "rendang satu", "nasi dua"]);
  assert.ok(events.some((e) => e.includes("#2 dropped: same text")));
});

test("adaptive VAD adapts to noisy warung ambient floor without endless triggers", () => {
  const vad = new VadSegmenter({ adaptive: true });
  const events: VadEvent[] = [];
  // Steady ambient noise around 0.025 (frying pan / fan)
  let t = feed(vad, 0, 1500, 0.025, events);
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 0);
  // Real speech louder than ambient floor triggers cleanly and cuts on return to ambient
  t = feed(vad, t, 800, 0.12, events);
  feed(vad, t, 1400, 0.025, events);
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 1);
});

test("adaptive VAD recovers from loud continuous music after a forced cut instead of locking open", () => {
  const vad = new VadSegmenter({ adaptive: true, floorMultiplier: 3.0, maxThreshold: 0.16, maxUtteranceMs: 3000 });
  const events: VadEvent[] = [];
  // Quiet start then sudden loud music at 0.045 RMS
  let t = feed(vad, 0, 200, 0.005, events);
  t = feed(vad, t, 3100, 0.045, events); // triggers one forced cut
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 1);
  // After floor adapts to loud music (0.045 -> threshold 0.135), continuing music at 0.045 does NOT re-trigger!
  t = feed(vad, t, 5000, 0.045, events);
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 1);
  // Close-range voice louder than music (0.20) STILL triggers cleanly!
  t = feed(vad, t, 600, 0.2, events);
  feed(vad, t, 1400, 0.045, events);
  assert.equal(events.filter((e) => e.type === "utterance-end").length, 2);
});

test("VAD soft-cuts on a brief pause after softMaxUtteranceMs before hard-cutting mid-word", () => {
  const vad = new VadSegmenter({ threshold: 0.02, hangoverMs: 1200, maxUtteranceMs: 10_000, softMaxUtteranceMs: 7_000, softHangoverMs: 300 });
  const events: VadEvent[] = [];
  // 7.2s continuous speech, then a 350ms natural breath pause -> soft-cut (forced=false)
  let t = feed(vad, 0, 7200, 0.08, events);
  feed(vad, t, 350, 0.002, events);
  const ends = events.filter((e): e is Extract<VadEvent, { type: "utterance-end" }> => e.type === "utterance-end");
  assert.equal(ends.length, 1);
  assert.equal(ends[0].forced, false);
});

test("encodeWavBytes writes a valid 16-bit mono PCM WAV header and clamped samples", () => {
  const wav = encodeWavBytes([new Float32Array([0, 0.5, -0.5, 1.5, -1.5])], 16000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString("ascii"), "RIFF");
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString("ascii"), "WAVE");
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16000); // sampleRate
  assert.equal(view.getUint16(34, true), 16); // bitsPerSample
  assert.equal(view.getUint32(40, true), 10); // 5 samples * 2 bytes
  assert.equal(wav.byteLength, 54);
});

test("UtteranceQueue dedupes by recording time, not response arrival time, and supports exponential backoff", async () => {
  let clock = 0;
  const resolvers: Array<() => void> = [];
  const texts: string[] = [];
  const queue = new UtteranceQueue({
    concurrency: 3,
    transcribe: () => new Promise((resolve) => {
      resolvers.push(() => resolve({ text: "es teh satu", provider: "groq" }));
    }),
    onText: (t) => texts.push(t),
    onError: () => assert.fail("no error"),
    now: () => clock,
  });
  const blob = () => new Blob([new Uint8Array(4)], { type: "audio/wav" });
  void queue.push(blob()); // recorded at t=0
  clock = 3_000;
  void queue.push(blob()); // recorded 3s later -> different customer
  await new Promise((r) => setTimeout(r, 0));
  // Both responses arrive at the exact same instant (clock=5000)
  clock = 5_000;
  resolvers[0]();
  resolvers[1]();
  await queue.drain();
  assert.deepEqual(texts, ["es teh satu", "es teh satu"]);

  // Exponential backoff with maxAttempts=3
  const waits: number[] = [];
  let tries = 0;
  const retryQueue = new UtteranceQueue({
    maxAttempts: 3,
    retryDelayMs: 500,
    transcribe: async () => {
      tries++;
      if (tries < 3) throw new Error("network blip");
      return { text: "rendang dua", provider: "groq" };
    },
    onText: (t) => texts.push(t),
    onError: () => assert.fail("should succeed on 3rd attempt"),
    wait: async (ms) => { waits.push(ms); },
  });
  await retryQueue.push(blob());
  assert.deepEqual(waits, [500, 1000]);
  assert.equal(texts[2], "rendang dua");
});
