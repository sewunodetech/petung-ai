"use client";

import { rms, VadSegmenter, type VadOptions } from "./vad";

/** WebM/Opus where supported (Chrome, Firefox, Android); MP4/AAC for iOS Safari. */
export function pickRecorderMime(isSupported: (type: string) => boolean = (t) => MediaRecorder.isTypeSupported(t)) {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => {
    try { return isSupported(type); } catch { return false; }
  }) ?? "";
}

const PRE_ROLL_MS = 350;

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
  private worklet: AudioWorkletNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private recorder: MediaRecorder | null = null;
  private segmentStart = 0;
  private segmentHasSpeech = false;
  private preRoll: Float32Array[] = [];
  private speechChunks: Float32Array[] = [];
  private preRollMaxChunks = 7;
  private sampleRate = 16000;
  private useWorklet = false;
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
    try {
      this.ctx = new Ctx({ sampleRate: 16000 });
    } catch {
      this.ctx = new Ctx();
    }
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => undefined);
    this.sampleRate = this.ctx.sampleRate || 16000;
    const frameMs = this.o.frameMs ?? 50;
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
    if (this.useWorklet) {
      this.mime = "audio/wav";
      this.running = true;
      this.o.onDebug?.(`vad worklet start rate=${this.sampleRate}Hz preRoll=${PRE_ROLL_MS}ms speechBand=150-3400Hz`);
      return;
    }

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    bandNode.connect(this.analyser);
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
    }, frameMs);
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
        this.workletFrame(level, pcm, Date.now());
      };
      this.worklet = node;
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  private workletFrame(level: number, pcm: Float32Array, at: number) {
    this.o.onLevel?.(level);
    const wasSpeaking = this.seg.speaking;
    const event = this.seg.push(level, at);
    if (event?.type === "speech-start") {
      this.segmentHasSpeech = true;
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
      this.emitPcmUtterance();
    } else if (event?.type === "noise-discarded") {
      this.segmentHasSpeech = false;
      this.speechChunks = [];
    }
  }

  private emitPcmUtterance() {
    const chunks = this.speechChunks;
    this.speechChunks = [];
    this.segmentHasSpeech = false;
    if (!chunks.length) return;
    const wav = encodeWavBytes(chunks, this.sampleRate);
    this.o.onUtterance(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }));
  }

  /** Ends capture; a pending utterance is emitted before resolving. */
  async stop() {
    if (!this.running) return;
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const keep = this.segmentHasSpeech || this.seg.speaking;
    this.seg.reset();
    if (this.useWorklet) {
      if (this.worklet) {
        this.worklet.port.onmessage = null;
        this.worklet.disconnect();
        this.worklet = null;
      }
      if (keep && this.speechChunks.length) this.emitPcmUtterance();
      this.preRoll = [];
      this.speechChunks = [];
    } else {
      await this.endSegment(keep);
    }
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
