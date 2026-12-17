"use client";

import { rms, VadSegmenter, type VadOptions } from "./vad";
import { SileroStream, type SileroStatus } from "./silero";

/** WebM/Opus where supported (Chrome, Firefox, Android); MP4/AAC for iOS Safari. */
export function pickRecorderMime(isSupported: (type: string) => boolean = (t) => MediaRecorder.isTypeSupported(t)) {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => {
    try { return isSupported(type); } catch { return false; }
  }) ?? "";
}

const PRE_ROLL_MS = 350;
export const clipInfo = new WeakMap<Blob, { durationMs: number; cut: "pause" | "limit" | "stop" }>();

/** Remove only near-digital silence at clip edges, never pauses between words.
 * Peak below -70 dBFS is far below the VAD threshold, preserving quiet syllables. */
export function trimSilentFrames(chunks: Float32Array[]) {
  const silent = (frame: Float32Array) => frame.every(sample => Math.abs(sample) < 0.0003);
  let start = 0;
  let end = chunks.length;
  while (start < end && silent(chunks[start])) start++;
  while (end > start && silent(chunks[end - 1])) end--;
  return chunks.slice(start, end);
}

/** Encodes mono Float32 PCM chunks into a standard 16-bit PCM WAV byte buffer. */
export function encodeWavBytes(chunks: Float32Array[], sampleRate: number): Uint8Array {
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const dataBytes = totalSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buf);
}

const VAD_WORKLET_SOURCE = `
class PetungVadProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.frameSize = (options.processorOptions && options.processorOptions.frameSize) || 800;
    this.rawBuf = new Float32Array(this.frameSize);
    this.filled = 0;
    this.bandSumSq = 0;
  }
  process(inputs) {
    const raw = inputs[0] && inputs[0][0];
    const band = (inputs[1] && inputs[1][0]) || raw;
    if (!raw || !raw.length) return true;
    for (let i = 0; i < raw.length; i++) {
      this.rawBuf[this.filled++] = raw[i];
      const b = band && i < band.length ? band[i] : raw[i];
      this.bandSumSq += b * b;
      if (this.filled >= this.frameSize) {
        const out = this.rawBuf;
        const level = Math.sqrt(this.bandSumSq / this.filled);
        this.rawBuf = new Float32Array(this.frameSize);
        this.filled = 0;
        this.bandSumSq = 0;
        this.port.postMessage({ level, pcm: out }, [out.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("petung-vad-processor", PetungVadProcessor);
`;

export function canRecordUtterances() {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined"
    && !!navigator.mediaDevices?.getUserMedia
    && typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) !== "undefined";
}

const DEFAULT_WATCHDOG_INTERVAL_MS = 1_000;
const DEFAULT_STALL_TIMEOUT_MS = 4_000;
const DEFAULT_MAX_RESUME_ATTEMPTS = 3;

export interface VadRecorderOptions {
  onSilero?: (status: SileroStatus) => void;
  onNoiseDiscarded?: () => void;
  onUtterance: (audio: Blob) => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
  onCaptureGap?: () => void;
  onCaptureError?: (message: string) => void;
  onLevel?: (level: number) => void;
  onDebug?: (event: string) => void;
  vad?: VadOptions;
  frameMs?: number;
  /** Restart a silent segment after this long so idle audio never piles up. */
  idleRollMs?: number;
  /** Disable browser AGC and raise adaptive threshold for loud music / busy street warungs. */
  noisyMode?: boolean;
  /** Watchdog check interval (ms) for detecting suspended context or stalled frames. */
  watchdogIntervalMs?: number;
  /** Duration (ms) without frames before considering capture stalled. */
  stallTimeoutMs?: number;
  /** Max automatic AudioContext.resume() attempts before reporting an unrecoverable error. */
  maxResumeAttempts?: number;
}

/**
 * One mic stream, analysed continuously; MediaRecorder segments are rolled at
 * each utterance end so every upload is a complete, standalone file. The next
 * segment starts immediately, so capture never pauses during uploads.
 */
export class VadRecorder {
  private silero?: SileroStream;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private recorder: MediaRecorder | null = null;
  private segmentStart = 0;
  private readonly pendingSegments = new Set<Promise<void>>();
  private segmentHasSpeech = false;
  private speechActive = false;
  private speechGeneration = 0;
  private preRoll: Float32Array[] = [];
  private speechChunks: Float32Array[] = [];
  private preRollMaxChunks = 7;
  private sampleRate = 16000;
  private useWorklet = false;
  private readonly seg: VadSegmenter;
  private mime = "";
  private running = false;
  private cleanups: Array<() => void> = [];
  private lastFrameAt = 0;
  private trackMutedAt: number | null = null;
  private resumeAttempts = 0;
  private resuming = false;
  private resumeStartedAt = 0;
  private captureErrorReported = false;

  constructor(private readonly o: VadRecorderOptions) {
    this.seg = new VadSegmenter({
      adaptive: true,
      ...(o.noisyMode ? { floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 280, maxUtteranceMs: 15_000 } : {}),
      ...o.vad,
    });
  }

  get mimeType() { return this.mime; }

  async start() {
    this.captureErrorReported = false;
    this.resumeAttempts = 0;
    this.resuming = false;
    this.resumeStartedAt = 0;
    this.speechActive = false;
    this.trackMutedAt = null;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          // Turning AGC off in noisy/music mode prevents the mic from amplifying distant music during pauses.
          autoGainControl: !this.o.noisyMode,
          channelCount: 1,
        },
      });
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        this.ctx = new Ctx({ sampleRate: 16000 });
      } catch {
        this.ctx = new Ctx();
      }
      // The watchdog owns recovery. A suspended context may leave resume() pending indefinitely.
      this.sampleRate = this.ctx.sampleRate || 16000;
      const useSilero = this.o.onSilero && this.sampleRate === 16000;
      const frameMs = useSilero ? 32 : this.o.frameMs ?? 50;
      this.preRollMaxChunks = Math.max(1, Math.ceil(PRE_ROLL_MS / frameMs));
      this.preRoll = [];
      this.speechChunks = [];
      const source = this.ctx.createMediaStreamSource(this.stream);
      // Focus VAD energy analysis on human speech band (150–3400 Hz) so frying pans,
      // fans, clinking plates, and passing motorbikes do not trigger false recordings.
      // Raw mic PCM stays untouched for Whisper fidelity.
      let bandNode: AudioNode = source;
      if (typeof this.ctx.createBiquadFilter === "function") {
        const highpass = this.ctx.createBiquadFilter();
        highpass.type = "highpass";
        highpass.frequency.value = 150;
        const lowpass = this.ctx.createBiquadFilter();
        lowpass.type = "lowpass";
        lowpass.frequency.value = 3400;
        source.connect(highpass);
        highpass.connect(lowpass);
        bandNode = lowpass;
      }

      // Prefer AudioWorklet + 350ms PCM pre-roll ring buffer (audio thread, zero idle roll,
      // zero clipped first syllables, zero 4.9s silent padding). Fall back to MediaRecorder if unavailable.
      this.useWorklet = await this.tryStartWorklet(source, bandNode, Math.max(256, Math.round((this.sampleRate * frameMs) / 1000)));
      if (this.o.onSilero) {
        if (useSilero && this.useWorklet) {
          this.silero = new SileroStream(
            ({ level, pcm, at }, score) => this.workletFrame(level, pcm, at, score),
            this.o.onSilero,
          );
        } else this.o.onSilero("fallback");
      }
      if (this.useWorklet) {
        this.mime = "audio/wav";
        this.running = true;
        this.lastFrameAt = Date.now();
        this.attachHealthMonitors();
        this.o.onDebug?.(`vad worklet start rate=${this.sampleRate}Hz preRoll=${PRE_ROLL_MS}ms speechBand=150-3400Hz`);
        return;
      }

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      bandNode.connect(this.analyser);
      this.mime = pickRecorderMime();
      this.running = true;
      this.lastFrameAt = Date.now();
      this.attachHealthMonitors();
      this.o.onDebug?.(`vad recorder start mime=${this.mime || "default"} speechBand=150-3400Hz`);
      this.startSegment();
      const buf = new Float32Array(this.analyser.fftSize);
      this.timer = setInterval(() => {
        if (!this.analyser || !this.running) return;
        if (this.isContextSuspended()) {
          if (this.resumeAttempts < (this.o.maxResumeAttempts ?? DEFAULT_MAX_RESUME_ATTEMPTS)) {
            void this.tryResumeContext("analyser-tick");
          }
          return;
        }
        this.analyser.getFloatTimeDomainData(buf);
        this.frame(rms(buf), Date.now());
      }, frameMs);
    } catch (err) {
      await this.cleanupPartialStart();
      throw err;
    }
  }

  private async cleanupPartialStart() {
    this.silero?.stop();
    this.silero = undefined;
    this.runCleanups();
    if (this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.onprocessorerror = null;
      this.worklet.disconnect();
      this.worklet = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    await this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
  }

  private isContextSuspended() {
    const state = this.ctx?.state as string | undefined;
    return state === "suspended" || state === "interrupted";
  }

  private attachHealthMonitors() {
    this.runCleanups();
    if (this.ctx && typeof this.ctx.addEventListener === "function") {
      const ctx = this.ctx;
      const onStateChange = () => {
        if (!this.running || this.captureErrorReported) return;
        if (ctx.state === "closed") {
          void this.handleCaptureError("AudioContext closed unexpectedly");
        } else if (this.isContextSuspended()) {
          void this.tryResumeContext("statechange");
        }
      };
      ctx.addEventListener("statechange", onStateChange);
      this.cleanups.push(() => ctx.removeEventListener("statechange", onStateChange));
    }

    const tracks = this.stream?.getAudioTracks?.() ?? this.stream?.getTracks?.() ?? [];
    for (const track of tracks) {
      if (track.readyState === "ended") {
        void this.handleCaptureError("Microphone track ended");
        return;
      }
      if (typeof track.addEventListener === "function") {
        const onEnded = () => {
          if (!this.running || this.captureErrorReported) return;
          void this.handleCaptureError("Microphone track ended");
        };
        const onMute = () => {
          if (!this.running || this.captureErrorReported) return;
          this.trackMutedAt = Date.now();
          this.o.onDebug?.("vad track muted");
        };
        const onUnmute = () => {
          if (!this.running || this.captureErrorReported) return;
          this.trackMutedAt = null;
          this.o.onDebug?.("vad track unmuted");
          if (this.isContextSuspended()) void this.tryResumeContext("track-unmute");
        };
        track.addEventListener("ended", onEnded);
        track.addEventListener("mute", onMute);
        track.addEventListener("unmute", onUnmute);
        this.cleanups.push(() => {
          track.removeEventListener("ended", onEnded);
          track.removeEventListener("mute", onMute);
          track.removeEventListener("unmute", onUnmute);
        });
      }
    }

    const intervalMs = Math.max(20, this.o.watchdogIntervalMs ?? DEFAULT_WATCHDOG_INTERVAL_MS);
    this.watchdog = setInterval(() => this.checkHealth(Date.now()), intervalMs);
    if (this.isContextSuspended()) void this.tryResumeContext("start");
  }

  private runCleanups() {
    for (const fn of this.cleanups) {
      try { fn(); } catch { /* ignore cleanup error */ }
    }
    this.cleanups = [];
  }

  private async tryResumeContext(reason: string) {
    if (!this.running || this.captureErrorReported || !this.ctx || this.resuming) return;
    const maxAttempts = this.o.maxResumeAttempts ?? DEFAULT_MAX_RESUME_ATTEMPTS;
    if (this.resumeAttempts >= maxAttempts) return;
    this.resuming = true;
    this.resumeStartedAt = Date.now();
    this.resumeAttempts++;
    this.o.onDebug?.(`vad context ${this.ctx.state} (${reason}), resume attempt ${this.resumeAttempts}/${maxAttempts}`);
    try {
      await this.ctx.resume();
    } catch (err) {
      this.o.onDebug?.(`vad context resume failed: ${(err as Error)?.message ?? String(err)}`);
    } finally {
      this.resuming = false;
    }
  }

  private checkHealth(now: number) {
    if (!this.running || this.captureErrorReported) return;

    const tracks = this.stream?.getAudioTracks?.() ?? this.stream?.getTracks?.() ?? [];
    if (tracks.some((t) => t.readyState === "ended")) {
      void this.handleCaptureError("Microphone track ended");
      return;
    }

    if (!this.ctx || this.ctx.state === "closed") {
      void this.handleCaptureError("AudioContext closed unexpectedly");
      return;
    }

    const stallTimeoutMs = this.o.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
    const maxResumeAttempts = this.o.maxResumeAttempts ?? DEFAULT_MAX_RESUME_ATTEMPTS;
    const stalled = now - this.lastFrameAt >= stallTimeoutMs;
    const resumeHung = this.resuming && now - this.resumeStartedAt >= stallTimeoutMs;
    const mutedTrack = tracks.some((t) => t.muted);

    if (this.isContextSuspended()) {
      if (this.resumeAttempts < maxResumeAttempts && !this.resuming) {
        void this.tryResumeContext("watchdog");
      } else if ((!this.resuming || resumeHung) && stalled) {
        void this.handleCaptureError("AudioContext remained suspended after resume attempts");
      }
      return;
    }

    if (mutedTrack && this.trackMutedAt === null) {
      this.trackMutedAt = now;
    } else if (!mutedTrack) {
      this.trackMutedAt = null;
    }

    // Muted tracks can continue delivering zero-filled frames.
    if (this.trackMutedAt !== null && now - this.trackMutedAt >= stallTimeoutMs) {
      void this.handleCaptureError("Microphone track muted");
      return;
    }
    if (stalled) {
      if (this.resumeAttempts < maxResumeAttempts && !this.resuming) {
        void this.tryResumeContext("frame-stall");
      } else if (!this.resuming || resumeHung) {
        void this.handleCaptureError("Audio capture stalled with no incoming frames");
      }
    }
  }

  private async handleCaptureError(message: string) {
    if (!this.running || this.captureErrorReported) return;
    this.captureErrorReported = true;
    // Flag interrupted speech before stop() can emit a partial clip and release the batch.
    this.o.onCaptureGap?.();
    this.o.onDebug?.(`vad capture error: ${message}`);
    await this.stop();
    this.o.onCaptureError?.(message);
  }

  private notifySpeechEnd() {
    if (!this.speechActive) return;
    this.speechActive = false;
    this.o.onSpeechEnd?.();
  }

  private async tryStartWorklet(rawSource: AudioNode, bandSource: AudioNode, frameSize: number): Promise<boolean> {
    if (!this.ctx?.audioWorklet || typeof AudioWorkletNode === "undefined" || typeof URL.createObjectURL !== "function") {
      return false;
    }
    const blobUrl = URL.createObjectURL(new Blob([VAD_WORKLET_SOURCE], { type: "application/javascript" }));
    try {
      await this.ctx.audioWorklet.addModule(blobUrl);
      const node = new AudioWorkletNode(this.ctx, "petung-vad-processor", {
        numberOfInputs: 2,
        numberOfOutputs: 0,
        channelCount: 1,
        processorOptions: { frameSize },
      });
      rawSource.connect(node, 0, 0);
      bandSource.connect(node, 0, 1);
      node.port.onmessage = (event: MessageEvent<{ level: number; pcm: Float32Array }>) => {
        if (!this.running) return;
        const { level, pcm } = event.data;
        const at = Date.now();
        this.lastFrameAt = at;
        this.resumeAttempts = 0;
        if (this.silero) this.silero.push({ level, pcm, at });
        else this.workletFrame(level, pcm, at);
      };
      node.onprocessorerror = () => {
        if (!this.running || this.captureErrorReported) return;
        void this.handleCaptureError("Audio worklet processor error");
      };
      this.worklet = node;
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  private workletFrame(level: number, pcm: Float32Array, at: number, score?: number) {
    this.o.onLevel?.(level);
    const wasSpeaking = this.seg.speaking;
    const event = this.seg.push(level, at, score);
    if (event?.type === "speech-start") {
      this.segmentHasSpeech = true;
      this.speechActive = true;
      this.speechGeneration++;
      this.speechChunks = [...this.preRoll, pcm];
      this.preRoll = [];
      this.o.onSpeechStart?.();
      return;
    }
    if (wasSpeaking || this.seg.speaking) {
      this.speechChunks.push(pcm);
    } else {
      this.preRoll.push(pcm);
      if (this.preRoll.length > this.preRollMaxChunks) this.preRoll.shift();
    }
    if (event?.type === "utterance-end") {
      this.o.onDebug?.(`utterance end ${event.speechMs}ms speech${event.forced ? " (max length)" : ""}`);
      this.emitPcmUtterance(event.forced ? "limit" : "pause");
      this.notifySpeechEnd();
    } else if (event?.type === "noise-discarded") {
      this.o.onNoiseDiscarded?.();
      this.segmentHasSpeech = false;
      this.speechChunks = [];
      this.notifySpeechEnd();
    }
  }

  private emitPcmUtterance(cut: "pause" | "limit" | "stop" = "stop") {
    const chunks = trimSilentFrames(this.speechChunks);
    this.speechChunks = [];
    this.segmentHasSpeech = false;
    if (!chunks.length) return;
    const wav = encodeWavBytes(chunks, this.sampleRate);
    const audio = new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" });
    clipInfo.set(audio, { cut, durationMs: Math.round((audio.size - 44) * 500 / this.sampleRate) });
    this.o.onUtterance(audio);
  }

  /** Ends capture; a pending utterance is emitted before resolving. */
  async stop() {
    if (!this.running) return;
    this.running = false;
    this.runCleanups();
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.silero?.stop();
    this.silero = undefined;
    const hadSpeech = this.speechActive;
    const keep = this.segmentHasSpeech || this.seg.speaking;
    this.speechActive = false;
    this.seg.reset();
    if (this.useWorklet) {
      if (this.worklet) {
        this.worklet.port.onmessage = null;
        this.worklet.onprocessorerror = null;
        this.worklet.disconnect();
        this.worklet = null;
      }
      if (keep && this.speechChunks.length) this.emitPcmUtterance();
      if (hadSpeech) this.o.onSpeechEnd?.();
      this.preRoll = [];
      this.speechChunks = [];
    } else {
      await Promise.all([...this.pendingSegments, this.endSegment(keep)]);
      if (hadSpeech) this.o.onSpeechEnd?.();
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    await this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
  }

  private frame(level: number, at: number) {
    this.lastFrameAt = at;
    this.resumeAttempts = 0;
    this.o.onLevel?.(level);
    const event = this.seg.push(level, at);
    if (event?.type === "speech-start") {
      this.segmentHasSpeech = true;
      this.speechActive = true;
      this.speechGeneration++;
      this.o.onSpeechStart?.();
    } else if (event?.type === "utterance-end") {
      this.o.onDebug?.(`utterance end ${event.speechMs}ms speech${event.forced ? " (max length)" : ""}`);
      const gen = this.speechGeneration;
      this.speechActive = false;
      void this.roll(true, () => {
        if (this.speechGeneration === gen) this.o.onSpeechEnd?.();
      }, event.forced);
    } else if (event?.type === "noise-discarded") {
      this.o.onNoiseDiscarded?.();
      this.segmentHasSpeech = false;
      this.notifySpeechEnd();
      void this.roll(false);
    } else if (!this.seg.speaking && at - this.segmentStart > (this.o.idleRollMs ?? 5_000)) {
      void this.roll(false);
    }
  }

  private async roll(keep: boolean, onAfterUtterance?: () => void, forced = false) {
    const done = this.endSegment(keep, onAfterUtterance, forced);
    this.pendingSegments.add(done);
    try {
      if (this.running) this.startSegment();
      await done;
    } finally {
      this.pendingSegments.delete(done);
    }
  }

  private startSegment() {
    if (!this.stream) return;
    const recorder = new MediaRecorder(this.stream, { ...(this.mime ? { mimeType: this.mime } : {}), audioBitsPerSecond: 32000 });
    this.recorder = recorder;
    this.segmentStart = Date.now();
    this.segmentHasSpeech = false;
    recorder.start();
  }

  private endSegment(keep: boolean, onAfterUtterance?: () => void, forced = false) {
    const recorder = this.recorder;
    const durationMs = Math.max(0, Date.now() - this.segmentStart);
    this.recorder = null;
    if (!recorder || recorder.state === "inactive") {
      onAfterUtterance?.();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        if (keep && chunks.length) {
          const audio = new Blob(chunks, { type: recorder.mimeType || this.mime || "audio/webm" });
          clipInfo.set(audio, { durationMs, cut: forced ? "limit" : onAfterUtterance ? "pause" : "stop" });
          this.o.onUtterance(audio);
        }
        onAfterUtterance?.();
        resolve();
      };
      recorder.stop();
    });
  }
}
