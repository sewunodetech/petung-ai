import assert from "node:assert/strict";
import test from "node:test";
import { VadSegmenter, type VadEvent } from "../src/lib/vad.ts";
import { VadRecorder } from "../src/lib/vad-recorder.ts";

function feedFrames(vad: VadSegmenter, startAt: number, count: number, stepMs: number, level: number, out: VadEvent[]) {
  let at = startAt;
  for (let i = 0; i < count; i++, at += stepMs) {
    const ev = vad.push(level, at);
    if (ev) out.push(ev);
  }
  return at;
}

class FakeEventTarget {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, cb: () => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }
  removeEventListener(type: string, cb: () => void) {
    this.listeners.get(type)?.delete(cb);
  }
  dispatch(type: string) {
    for (const cb of [...(this.listeners.get(type) ?? [])]) cb();
  }
  listenerCount(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeTrack extends FakeEventTarget {
  readyState: "live" | "ended" = "live";
  muted = false;
  stopped = false;
  stop() {
    this.stopped = true;
    this.readyState = "ended";
  }
}

class FakeAudioContext extends FakeEventTarget {
  state: "running" | "suspended" | "closed" | "interrupted" = "running";
  sampleRate = 16000;
  resumeCalls = 0;
  closed = false;
  resumeBehavior: "succeed" | "stay-suspended" | "reject" = "succeed";
  audioWorklet?: { addModule: (url: string) => Promise<void> };
  analyserLevel = 0;

  constructor(opts?: { enableWorklet?: boolean }) {
    super();
    if (opts?.enableWorklet !== false) {
      this.audioWorklet = { addModule: async () => undefined };
    }
  }

  async resume() {
    this.resumeCalls++;
    if (this.resumeBehavior === "reject") throw new Error("resume blocked");
    if (this.resumeBehavior === "succeed") {
      this.state = "running";
      this.dispatch("statechange");
    }
  }

  async close() {
    this.closed = true;
    this.state = "closed";
  }

  createMediaStreamSource() {
    return { connect: () => undefined };
  }

  createBiquadFilter() {
    return { type: "", frequency: { value: 0 }, connect: () => undefined };
  }

  createAnalyser() {
    return {
      fftSize: 1024,
      connect: () => undefined,
      getFloatTimeDomainData: (buf: Float32Array) => {
        buf.fill(this.analyserLevel);
      },
    };
  }
}

class FakeWorkletNode {
  static latest: FakeWorkletNode | null = null;
  port: { onmessage: ((ev: MessageEvent<{ level: number; pcm: Float32Array }>) => void) | null } = { onmessage: null };
  onprocessorerror: (() => void) | null = null;
  disconnected = false;
  constructor() {
    FakeWorkletNode.latest = this;
  }
  disconnect() {
    this.disconnected = true;
  }
  emit(level: number, samples = 800) {
    const pcm = new Float32Array(samples).fill(level);
    this.port.onmessage?.({ data: { level, pcm } } as MessageEvent<{ level: number; pcm: Float32Array }>);
  }
}

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((ev: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) });
      this.onstop?.();
    }, 5);
  }
}

function installBrowserMocks(opts: { enableWorklet?: boolean } = {}) {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    navigatorDesc: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    AudioWorkletNode: g.AudioWorkletNode,
    MediaRecorder: g.MediaRecorder,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  const track = new FakeTrack();
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  };
  let latestCtx: FakeAudioContext | null = null;
  FakeWorkletNode.latest = null;

  class MockAudioContext extends FakeAudioContext {
    constructor() {
      super({ enableWorklet: opts.enableWorklet });
      latestCtx = this;
    }
  }

  g.window = { AudioContext: MockAudioContext };
  Object.defineProperty(globalThis, "navigator", {
    value: { mediaDevices: { getUserMedia: async () => stream } },
    configurable: true,
    writable: true,
  });
  g.AudioWorkletNode = opts.enableWorklet === false ? undefined : FakeWorkletNode;
  g.MediaRecorder = FakeMediaRecorder;
  URL.createObjectURL = () => "blob:mock-worklet";
  URL.revokeObjectURL = () => undefined;

  return {
    track,
    getCtx: () => latestCtx!,
    getWorklet: () => FakeWorkletNode.latest!,
    restore: () => {
      g.window = saved.window;
      if (saved.navigatorDesc) {
        Object.defineProperty(globalThis, "navigator", saved.navigatorDesc);
      } else {
        delete g.navigator;
      }
      g.AudioWorkletNode = saved.AudioWorkletNode;
      g.MediaRecorder = saved.MediaRecorder;
      URL.createObjectURL = saved.createObjectURL;
      URL.revokeObjectURL = saved.revokeObjectURL;
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("adaptive VAD catches immediate speech on startup in normal and noisy modes", () => {
  // Normal adaptive mode: user starts speaking immediately at 0.06 RMS on frame 0
  const normal = new VadSegmenter({ adaptive: true });
  const normalEvents: VadEvent[] = [];
  let t = feedFrames(normal, 0, 12, 50, 0.06, normalEvents); // 600ms speech
  feedFrames(normal, t, 30, 50, 0.004, normalEvents); // 1500ms silence
  assert.deepEqual(normalEvents.map((e) => e.type), ["speech-start", "utterance-end"]);
  assert.equal(normalEvents[0].at, 0);

  // Noisy mode parameters: user starts speaking immediately at 0.08 RMS on frame 0
  const noisy = new VadSegmenter({ adaptive: true, floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 280 });
  const noisyEvents: VadEvent[] = [];
  t = feedFrames(noisy, 0, 10, 50, 0.08, noisyEvents); // 500ms speech
  feedFrames(noisy, t, 30, 50, 0.008, noisyEvents); // 1500ms silence
  assert.deepEqual(noisyEvents.map((e) => e.type), ["speech-start", "utterance-end"]);
  assert.equal(noisyEvents[0].at, 0);
});

test("short speech like 384ms 'dua' is preserved in noisy mode while brief clicks are discarded", () => {
  // 6 frames * 64ms = 384ms after ambient floor settles
  const vad = new VadSegmenter({ adaptive: true, floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 280 });
  const events: VadEvent[] = [];
  let t = feedFrames(vad, 0, 10, 64, 0.015, events); // ambient
  t = feedFrames(vad, t, 6, 64, 0.12, events); // 384ms "dua"
  t = feedFrames(vad, t, 22, 64, 0.015, events); // silence > 1200ms
  const end = events.find((e): e is Extract<VadEvent, { type: "utterance-end" }> => e.type === "utterance-end");
  assert.ok(end, "384ms utterance must not be discarded");
  assert.equal(end.speechMs, 384);

  // Immediate 384ms "dua" starting at t=0
  const immediate = new VadSegmenter({ adaptive: true, floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 280 });
  const immEvents: VadEvent[] = [];
  t = feedFrames(immediate, 0, 6, 64, 0.12, immEvents); // 384ms from t=0
  feedFrames(immediate, t, 22, 64, 0.01, immEvents);
  const immEnd = immEvents.find((e): e is Extract<VadEvent, { type: "utterance-end" }> => e.type === "utterance-end");
  assert.ok(immEnd, "immediate 384ms utterance must not be discarded");
  assert.equal(immEnd.speechMs, 384);

  // Short 128ms click is still discarded
  const clickVad = new VadSegmenter({ adaptive: true, floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 280 });
  const clickEvents: VadEvent[] = [];
  t = feedFrames(clickVad, 0, 5, 64, 0.015, clickEvents);
  t = feedFrames(clickVad, t, 2, 64, 0.2, clickEvents); // 128ms click
  feedFrames(clickVad, t, 22, 64, 0.015, clickEvents);
  assert.deepEqual(clickEvents.map((e) => e.type), ["speech-start", "noise-discarded"]);
});

test("VadRecorder noisyMode emits 384ms 'dua' and fires onSpeechEnd after onUtterance", async () => {
  const env = installBrowserMocks({ enableWorklet: true });
  try {
    const order: string[] = [];
    const recorder = new VadRecorder({
      noisyMode: true,
      frameMs: 64,
      vad: { hangoverMs: 120 },
      watchdogIntervalMs: 500,
      onSpeechStart: () => order.push("speech-start"),
      onUtterance: (blob) => {
        assert.ok(blob.size > 44);
        order.push("utterance");
      },
      onSpeechEnd: () => order.push("speech-end"),
    });
    await recorder.start();
    const worklet = env.getWorklet();
    // 2 ambient frames, then 6 voiced frames (~384ms "dua"), then silence past hangoverMs
    worklet.emit(0.01);
    await sleep(64);
    worklet.emit(0.01);
    await sleep(64);
    for (let i = 0; i < 6; i++) {
      worklet.emit(0.14);
      await sleep(64);
    }
    for (let i = 0; i < 4; i++) {
      worklet.emit(0.01);
      await sleep(50);
    }
    assert.deepEqual(order, ["speech-start", "utterance", "speech-end"]);
    // Stopping while idle must not fire a duplicate onSpeechEnd
    await recorder.stop();
    assert.deepEqual(order, ["speech-start", "utterance", "speech-end"]);
  } finally {
    env.restore();
  }
});

test("VadRecorder fires onSpeechEnd on noise-discarded and on stop() during speech", async () => {
  const env = installBrowserMocks({ enableWorklet: true });
  try {
    const order: string[] = [];
    const recorder = new VadRecorder({
      vad: { minSpeechMs: 250, hangoverMs: 80 },
      watchdogIntervalMs: 500,
      onSpeechStart: () => order.push("speech-start"),
      onUtterance: () => order.push("utterance"),
      onSpeechEnd: () => order.push("speech-end"),
    });
    await recorder.start();
    const worklet = env.getWorklet();

    // 1) Noise click -> speech-start then speech-end without utterance
    worklet.emit(0.005);
    await sleep(40);
    worklet.emit(0.15);
    await sleep(40);
    worklet.emit(0.005);
    await sleep(100);
    worklet.emit(0.005);
    assert.deepEqual(order, ["speech-start", "speech-end"]);

    // 2) Active speech interrupted by stop() -> utterance then speech-end
    order.length = 0;
    worklet.emit(0.15);
    await sleep(40);
    worklet.emit(0.15);
    await recorder.stop();
    assert.deepEqual(order, ["speech-start", "utterance", "speech-end"]);
  } finally {
    env.restore();
  }
});

test("VadRecorder fallback MediaRecorder mode fires onSpeechEnd after onUtterance", async () => {
  const env = installBrowserMocks({ enableWorklet: false });
  try {
    const order: string[] = [];
    const recorder = new VadRecorder({
      frameMs: 25,
      vad: { adaptive: false, threshold: 0.02, minSpeechMs: 50, hangoverMs: 60 },
      watchdogIntervalMs: 500,
      onSpeechStart: () => order.push("speech-start"),
      onUtterance: () => order.push("utterance"),
      onSpeechEnd: () => order.push("speech-end"),
    });
    await recorder.start();
    const ctx = env.getCtx();
    ctx.analyserLevel = 0.1;
    await sleep(100);
    ctx.analyserLevel = 0.001;
    await sleep(130);
    assert.deepEqual(order, ["speech-start", "utterance", "speech-end"]);
    await recorder.stop();
  } finally {
    env.restore();
  }
});

test("VadRecorder auto-resumes suspended AudioContext in worklet mode without error", async () => {
  const env = installBrowserMocks({ enableWorklet: true });
  try {
    const errors: string[] = [];
    const recorder = new VadRecorder({
      watchdogIntervalMs: 30,
      stallTimeoutMs: 120,
      maxResumeAttempts: 3,
      onUtterance: () => undefined,
      onCaptureError: (m) => errors.push(m),
    });
    await recorder.start();
    const ctx = env.getCtx();
    const worklet = env.getWorklet();

    ctx.resumeBehavior = "succeed";
    ctx.state = "suspended";
    ctx.dispatch("statechange");
    await sleep(40);
    assert.equal(ctx.state, "running");
    assert.equal(ctx.resumeCalls, 1);

    // Frames continue flowing; watchdog stays happy
    worklet.emit(0.005);
    await sleep(80);
    worklet.emit(0.005);
    assert.deepEqual(errors, []);
    await recorder.stop();
  } finally {
    env.restore();
  }
});

test("VadRecorder bounds resume attempts on persistent suspension and reports onCaptureError with cleanup", async () => {
  const env = installBrowserMocks({ enableWorklet: true });
  try {
    const errors: string[] = [];
    const recorder = new VadRecorder({
      watchdogIntervalMs: 25,
      stallTimeoutMs: 90,
      maxResumeAttempts: 2,
      onUtterance: () => undefined,
      onCaptureError: (m) => errors.push(m),
    });
    await recorder.start();
    const ctx = env.getCtx();
    const worklet = env.getWorklet();

    ctx.resumeBehavior = "stay-suspended";
    ctx.state = "suspended";
    ctx.dispatch("statechange");

    await sleep(220);
    assert.equal(errors.length, 1);
    assert.equal(ctx.resumeCalls, 2, "resume attempts must be bounded to maxResumeAttempts");
    assert.equal(ctx.closed, true, "AudioContext must be closed on unrecoverable stall");
    assert.equal(env.track.stopped, true, "Mic track must be stopped on unrecoverable stall");
    assert.equal(worklet.disconnected, true, "Worklet must be disconnected");
    assert.equal(ctx.listenerCount("statechange"), 0, "statechange listener must be cleaned up");
    assert.equal(env.track.listenerCount("ended"), 0, "track listeners must be cleaned up");

    // Ensure no further retries or duplicate errors occur after cleanup
    await sleep(100);
    assert.equal(ctx.resumeCalls, 2);
    assert.equal(errors.length, 1);
  } finally {
    env.restore();
  }
});

test("VadRecorder handles track ended, persistent track mute, and frame stall cleanly", async () => {
  // 1) Track ended
  {
    const env = installBrowserMocks({ enableWorklet: true });
    try {
      const events: string[] = [];
      const errors: string[] = [];
      const recorder = new VadRecorder({
        watchdogIntervalMs: 50,
        stallTimeoutMs: 200,
        onSpeechStart: () => events.push("speech-start"),
        onUtterance: () => events.push("utterance"),
        onSpeechEnd: () => events.push("speech-end"),
        onCaptureError: (m) => errors.push(m),
      });
      await recorder.start();
      env.getWorklet().emit(0.15);
      env.track.readyState = "ended";
      env.track.dispatch("ended");
      await sleep(30);
      assert.equal(errors.length, 1);
      assert.deepEqual(events, ["speech-start", "utterance", "speech-end"]);
      assert.equal(env.getCtx().closed, true);
    } finally {
      env.restore();
    }
  }

  // 2) Persistent track mute -> unrecoverable stall
  {
    const env = installBrowserMocks({ enableWorklet: true });
    try {
      const errors: string[] = [];
      const recorder = new VadRecorder({
        watchdogIntervalMs: 25,
        stallTimeoutMs: 80,
        onUtterance: () => undefined,
        onCaptureError: (m) => errors.push(m),
      });
      await recorder.start();
      env.track.muted = true;
      env.track.dispatch("mute");
      for (let frame = 0; frame < 8; frame++) {
        env.getWorklet().emit(0);
        await sleep(20);
      }
      assert.equal(errors.length, 1);
      assert.match(errors[0], /muted/i);
    } finally {
      env.restore();
    }
  }

  // 3) Frame stall while context stays running -> bounded resume then onCaptureError
  {
    const env = installBrowserMocks({ enableWorklet: true });
    try {
      const errors: string[] = [];
      const recorder = new VadRecorder({
        watchdogIntervalMs: 25,
        stallTimeoutMs: 70,
        maxResumeAttempts: 2,
        onUtterance: () => undefined,
        onCaptureError: (m) => errors.push(m),
      });
      await recorder.start();
      const ctx = env.getCtx();
      await sleep(220);
      assert.equal(errors.length, 1);
      assert.equal(ctx.resumeCalls, 2);
      assert.equal(ctx.closed, true);
    } finally {
      env.restore();
    }
  }

  // 4) Intentional stop() removes listeners and watchdog so later events never trigger onCaptureError
  {
    const env = installBrowserMocks({ enableWorklet: true });
    try {
      const errors: string[] = [];
      const recorder = new VadRecorder({
        watchdogIntervalMs: 25,
        stallTimeoutMs: 60,
        onUtterance: () => undefined,
        onCaptureError: (m) => errors.push(m),
      });
      await recorder.start();
      await recorder.stop();
      env.track.dispatch("ended");
      env.getCtx().dispatch("statechange");
      await sleep(120);
      assert.deepEqual(errors, []);
    } finally {
      env.restore();
    }
  }
});
