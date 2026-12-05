/** Energy-based voice activity detection: RMS threshold plus silence hangover. */

export interface VadOptions {
  /** RMS (0..1) above which a frame counts as speech. */
  threshold?: number;
  /** Silence after speech that ends an utterance. */
  hangoverMs?: number;
  /** Speech shorter than this (summed voiced frames) is treated as noise. */
  minSpeechMs?: number;
  /** Force-cut very long utterances so uploads stay small. */
  maxUtteranceMs?: number;
  /** Adapt threshold dynamically to ambient warung noise floor. */
  adaptive?: boolean;
}

export type VadEvent =
  | { type: "speech-start"; at: number }
  | { type: "utterance-end"; at: number; speechMs: number; forced: boolean }
  | { type: "noise-discarded"; at: number };

export const VAD_DEFAULTS = { threshold: 0.02, hangoverMs: 1200, minSpeechMs: 250, maxUtteranceMs: 25_000, adaptive: false } as const;

export function rms(samples: ArrayLike<number>) {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Feed one RMS value per analysis frame. Returns the event the frame caused,
 * if any. Pure and clock-injected so segmentation is unit-testable.
 */
export class VadSegmenter {
  private readonly o: Required<VadOptions>;
  private inSpeech = false;
  private startedAt = 0;
  private lastVoiceAt = 0;
  private lastFrameAt: number | null = null;
  private voicedMs = 0;
  private noiseFloor: number | null = null;

  constructor(options: VadOptions = {}) {
    this.o = { ...VAD_DEFAULTS, ...options };
  }

  get speaking() { return this.inSpeech; }

  get effectiveThreshold() {
    if (!this.o.adaptive || this.noiseFloor === null) return this.o.threshold;
    return Math.min(0.08, Math.max(0.012, this.noiseFloor * 2.5));
  }

  push(level: number, at: number): VadEvent | null {
    const dt = this.lastFrameAt === null ? 0 : Math.max(0, at - this.lastFrameAt);
    this.lastFrameAt = at;
    if (this.o.adaptive && !this.inSpeech) {
      if (this.noiseFloor === null) {
        this.noiseFloor = Math.min(level, 0.03);
      } else if (level < this.effectiveThreshold) {
        this.noiseFloor = this.noiseFloor * 0.92 + level * 0.08;
      } else {
        // Slowly follow steady rise in ambient noise (e.g. fan/frying)
        this.noiseFloor = this.noiseFloor * 0.995 + Math.min(level, 0.04) * 0.005;
      }
    }
    const voiced = level >= this.effectiveThreshold;
    if (!this.inSpeech) {
      if (!voiced) return null;
      this.inSpeech = true;
      this.startedAt = at;
      this.lastVoiceAt = at;
      this.voicedMs = 0;
      return { type: "speech-start", at };
    }
    if (voiced) {
      this.voicedMs += dt;
      this.lastVoiceAt = at;
    }
    if (at - this.startedAt >= this.o.maxUtteranceMs) return this.end(at, true);
    if (at - this.lastVoiceAt >= this.o.hangoverMs) return this.end(at, false);
    return null;
  }

  reset() {
    this.inSpeech = false;
    this.voicedMs = 0;
    this.lastFrameAt = null;
    this.noiseFloor = null;
  }

  private end(at: number, forced: boolean): VadEvent {
    this.inSpeech = false;
    const speechMs = this.voicedMs;
    this.voicedMs = 0;
    if (!forced && speechMs < this.o.minSpeechMs) return { type: "noise-discarded", at };
    return { type: "utterance-end", at, speechMs, forced };
  }
}
