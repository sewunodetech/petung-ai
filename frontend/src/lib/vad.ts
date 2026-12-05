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
}

export type VadEvent =
  | { type: "speech-start"; at: number }
  | { type: "utterance-end"; at: number; speechMs: number; forced: boolean }
  | { type: "noise-discarded"; at: number };

export const VAD_DEFAULTS = { threshold: 0.02, hangoverMs: 1200, minSpeechMs: 250, maxUtteranceMs: 25_000 } as const;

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

  constructor(options: VadOptions = {}) {
    this.o = { ...VAD_DEFAULTS, ...options };
  }

  get speaking() { return this.inSpeech; }

  push(level: number, at: number): VadEvent | null {
    const dt = this.lastFrameAt === null ? 0 : Math.max(0, at - this.lastFrameAt);
    this.lastFrameAt = at;
    const voiced = level >= this.o.threshold;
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
  }

  private end(at: number, forced: boolean): VadEvent {
    this.inSpeech = false;
    const speechMs = this.voicedMs;
    this.voicedMs = 0;
    if (!forced && speechMs < this.o.minSpeechMs) return { type: "noise-discarded", at };
    return { type: "utterance-end", at, speechMs, forced };
  }
}
