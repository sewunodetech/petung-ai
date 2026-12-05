"use client";

import { rms, VadSegmenter, type VadOptions } from "./vad";

/** WebM/Opus where supported (Chrome, Firefox, Android); MP4/AAC for iOS Safari. */
export function pickRecorderMime(isSupported: (type: string) => boolean = (t) => MediaRecorder.isTypeSupported(t)) {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => {
    try { return isSupported(type); } catch { return false; }
  }) ?? "";
}

export function canRecordUtterances() {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined"
    && !!navigator.mediaDevices?.getUserMedia
    && typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) !== "undefined";
}

interface VadRecorderOptions {
  onUtterance: (audio: Blob) => void;
  onSpeechStart?: () => void;
  onLevel?: (level: number) => void;
  onDebug?: (event: string) => void;
  vad?: VadOptions;
  frameMs?: number;
  /** Restart a silent segment after this long so idle audio never piles up. */
  idleRollMs?: number;
  /** Disable browser AGC and raise adaptive threshold for loud music / busy street warungs. */
  noisyMode?: boolean;
}

/**
 * One mic stream, analysed continuously; MediaRecorder segments are rolled at
 * each utterance end so every upload is a complete, standalone file. The next
 * segment starts immediately, so capture never pauses during uploads.
 */
export class VadRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private recorder: MediaRecorder | null = null;
  private segmentStart = 0;
  private segmentHasSpeech = false;
  private readonly seg: VadSegmenter;
  private mime = "";
  private running = false;

  constructor(private readonly o: VadRecorderOptions) {
    this.seg = new VadSegmenter({
      adaptive: true,
      ...(o.noisyMode ? { floorMultiplier: 3.4, maxThreshold: 0.16, minSpeechMs: 380, maxUtteranceMs: 15_000 } : {}),
      ...o.vad,
    });
  }

  get mimeType() { return this.mime; }

  async start() {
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
    this.ctx = new Ctx();
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => undefined);
    const source = this.ctx.createMediaStreamSource(this.stream);
    // Focus VAD energy analysis on human speech band (150–3400 Hz) so frying pans,
    // fans, clinking plates, and passing motorbikes do not trigger false recordings.
    // The raw mic stream passed to MediaRecorder stays untouched for Whisper fidelity.
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    if (typeof this.ctx.createBiquadFilter === "function") {
      const highpass = this.ctx.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = 150;
      const lowpass = this.ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.value = 3400;
      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(this.analyser);
    } else {
      source.connect(this.analyser);
    }
    this.mime = pickRecorderMime();
    this.running = true;
    this.o.onDebug?.(`vad recorder start mime=${this.mime || "default"} speechBand=150-3400Hz`);
    this.startSegment();
    const buf = new Float32Array(this.analyser.fftSize);
    this.timer = setInterval(() => {
      if (!this.analyser) return;
      if (this.ctx?.state === "suspended") void this.ctx.resume().catch(() => undefined);
      this.analyser.getFloatTimeDomainData(buf);
      this.frame(rms(buf), Date.now());
    }, this.o.frameMs ?? 50);
  }

  /** Ends capture; a pending utterance is emitted before resolving. */
  async stop() {
    if (!this.running) return;
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const keep = this.segmentHasSpeech || this.seg.speaking;
    this.seg.reset();
    await this.endSegment(keep);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    await this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
  }

  private frame(level: number, at: number) {
    this.o.onLevel?.(level);
    const event = this.seg.push(level, at);
    if (event?.type === "speech-start") {
      this.segmentHasSpeech = true;
      this.o.onSpeechStart?.();
    } else if (event?.type === "utterance-end") {
      this.o.onDebug?.(`utterance end ${event.speechMs}ms speech${event.forced ? " (max length)" : ""}`);
      void this.roll(true);
    } else if (event?.type === "noise-discarded") {
      this.segmentHasSpeech = false;
      void this.roll(false);
    } else if (!this.seg.speaking && at - this.segmentStart > (this.o.idleRollMs ?? 5_000)) {
      void this.roll(false);
    }
  }

  private async roll(keep: boolean) {
    const done = this.endSegment(keep);
    if (this.running) this.startSegment();
    await done;
  }

  private startSegment() {
    if (!this.stream) return;
    const recorder = new MediaRecorder(this.stream, { ...(this.mime ? { mimeType: this.mime } : {}), audioBitsPerSecond: 32000 });
    this.recorder = recorder;
    this.segmentStart = Date.now();
    this.segmentHasSpeech = false;
    recorder.start();
  }

  private endSegment(keep: boolean) {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder || recorder.state === "inactive") return Promise.resolve();
    return new Promise<void>((resolve) => {
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        if (keep && chunks.length) this.o.onUtterance(new Blob(chunks, { type: recorder.mimeType || this.mime || "audio/webm" }));
        resolve();
      };
      recorder.stop();
    });
  }
}
