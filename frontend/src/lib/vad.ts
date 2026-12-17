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
  /** After this duration, cut on the first brief micro-pause to avoid splitting words mid-syllable. */
  softMaxUtteranceMs?: number;
  /** Brief pause duration (ms) that triggers a clean soft-cut once past softMaxUtteranceMs. */
  softHangoverMs?: number;
  /** Adapt threshold dynamically to ambient warung noise floor. */
  adaptive?: boolean;
  /** Multiplier above ambient noise floor for adaptive threshold (higher = stricter in loud music). */
  floorMultiplier?: number;
  /** Maximum adaptive threshold cap. */
  maxThreshold?: number;
}

export type VadEvent =
  | { type: "speech-start"; at: number }
  | { type: "utterance-end"; at: number; speechMs: number; forced: boolean }
  | { type: "noise-discarded"; at: number };

export const VAD_DEFAULTS = {
  threshold: 0.02,
  hangoverMs: 1200,
  minSpeechMs: 250,
  maxUtteranceMs: 25_000,
  softMaxUtteranceMs: 18_000,
  softHangoverMs: 300,
  adaptive: false,
  floorMultiplier: 2.5,
  maxThreshold: 0.1,
} as const;

export function rms(samples: ArrayLike<number>) {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

const MAX_INITIAL_FRAME_MS = 100;
const INITIAL_ADAPTIVE_THRESHOLD = 0.03;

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
  private pendingFirstFrame = false;
  private noiseFloor: number | null = null;
  private activeMinLevel = Infinity;

  constructor(options: VadOptions = {}) {
    const merged = { ...VAD_DEFAULTS, ...options };
    if (options.maxUtteranceMs !== undefined && options.softMaxUtteranceMs === undefined) {
      merged.softMaxUtteranceMs = Math.round(options.maxUtteranceMs * 0.72);
    }
    this.o = merged;
  }

  get speaking() { return this.inSpeech; }

  get effectiveThreshold() {
    if (!this.o.adaptive || this.noiseFloor === null) return this.o.threshold;
    return Math.min(this.o.maxThreshold, Math.max(0.012, this.noiseFloor * this.o.floorMultiplier));
  }

  push(level: number, at: number, speechProbability?: number): VadEvent | null {
    const dt = this.lastFrameAt === null ? 0 : Math.max(0, at - this.lastFrameAt);
    this.lastFrameAt = at;
    if (this.o.adaptive && !this.inSpeech) {
      if (this.noiseFloor === null) {
        const initialThreshold = Math.min(this.o.maxThreshold, Math.max(this.o.threshold, INITIAL_ADAPTIVE_THRESHOLD));
        const initialFloorCap = initialThreshold / Math.max(this.o.floorMultiplier, 1);
        this.noiseFloor = Math.min(level, initialFloorCap);
      } else if (level < this.effectiveThreshold) {
        this.noiseFloor = this.noiseFloor * 0.9 + level * 0.1;
      } else {
        this.noiseFloor = this.noiseFloor * 0.99 + Math.min(level, 0.06) * 0.01;
      }
    }
    // A lower release threshold keeps softer syllables in an active phrase.
    const voiced = speechProbability === undefined
      ? level >= this.effectiveThreshold
      : speechProbability >= (this.inSpeech ? 0.35 : 0.5);
    if (!this.inSpeech) {
      if (!voiced) return null;
      this.inSpeech = true;
      this.startedAt = at;
      this.lastVoiceAt = at;
      this.voicedMs = dt > 0 ? Math.min(dt, MAX_INITIAL_FRAME_MS) : 0;
      this.pendingFirstFrame = dt === 0;
      this.activeMinLevel = level;
      return { type: "speech-start", at };
    }
    if (this.pendingFirstFrame && dt > 0) {
      this.voicedMs += Math.min(dt, MAX_INITIAL_FRAME_MS);
      this.pendingFirstFrame = false;
    }
    if (level < this.activeMinLevel) this.activeMinLevel = level;
    if (voiced) {
      this.voicedMs += dt;
      this.lastVoiceAt = at;
    }
    if (at - this.startedAt >= this.o.maxUtteranceMs) return this.end(at, true);
    if (at - this.startedAt >= this.o.softMaxUtteranceMs && at - this.lastVoiceAt >= this.o.softHangoverMs) {
      return this.end(at, false);
    }
    if (at - this.lastVoiceAt >= this.o.hangoverMs) return this.end(at, false);
    return null;
  }

  reset() {
    this.inSpeech = false;
    this.voicedMs = 0;
    this.pendingFirstFrame = false;
    this.lastFrameAt = null;
    this.noiseFloor = null;
    this.activeMinLevel = Infinity;
  }

  private end(at: number, forced: boolean): VadEvent {
    this.inSpeech = false;
    const speechMs = this.voicedMs;
    this.voicedMs = 0;
    this.pendingFirstFrame = false;
    // If continuous loud music forced a max-length cut, lift the noise floor to the
    // quietest frame observed during the forced segment so music stops locking VAD open.
    if (this.o.adaptive && forced && Number.isFinite(this.activeMinLevel)) {
      this.noiseFloor = Math.max(this.noiseFloor ?? 0, this.activeMinLevel);
    }
    this.activeMinLevel = Infinity;
    if (!forced && speechMs < this.o.minSpeechMs) return { type: "noise-discarded", at };
    return { type: "utterance-end", at, speechMs, forced };
  }
}
