/** Catat Seharian sends a batch after this long with no speech results. */
export const QUIET_MS = 4_000;
/** Faster flush when the buffered speech already has a clear payment/closing cue. */
export const QUIET_FAST_MS = 2_500;
/** Longer hold when the speaker ends on a connector or hesitation ("sama...", "bentar"). */
export const QUIET_HOLD_MS = 6_500;
export const QUIET_SECONDS = QUIET_MS / 1000;

const TRAILING_HOLD_RE = /\b(sama|terus|trus|minumnya|tambah|nambah|bentar|sebentar|tunggu|eh|eeh|anu|atau|dan|karo|kalih|sek|sik)\s*[,.…]*$/i;
const CLOSING_CUE_RE = /\b(qris|kris|tunai|cash|kes|transfer|uang\s+pas|kembalian|susuk|jujul|lunas|makasih|terima\s*kasih|suwun|matur\s*nuwun|totalnya|bungkus|(?:bayar|pakai|pake)\s+(?:guys|gais))\b/i;
const TRAILING_CONFIRM_RE = /\b(ya|yaa|oke|ok|sip)\s*[.!?]*$/i;

/** Picks an adaptive quiet window based on whether the transcript sounds unfinished or wrapped up. */
export function adaptiveQuietMs(transcript: string, baseMs = QUIET_MS): number {
  const trimmed = transcript.trim();
  if (!trimmed) return baseMs;
  if (TRAILING_HOLD_RE.test(trimmed)) return Math.max(baseMs, QUIET_HOLD_MS);
  if (CLOSING_CUE_RE.test(trimmed)) return Math.min(baseMs, QUIET_FAST_MS);
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (words >= 3 && TRAILING_CONFIRM_RE.test(trimmed)) return Math.min(baseMs, QUIET_FAST_MS);
  return baseMs;
}

export interface TranscriptBatch {
  clips?: string[];
  fromHistory?: boolean;
  typed?: boolean;
  id: string;
  transcript: string;
  createdAt: string;
  lowConfidence?: boolean;
  incomplete?: boolean;
}

type Timer = ReturnType<typeof setTimeout>;

interface BatcherOptions {
  onBatch: (batch: TranscriptBatch) => void;
  quietMs?: number;
  /** Adjusts quiet window automatically (faster on closing cues, longer on hanging connectors). */
  adaptive?: boolean;
  /** Optional hard upper bound from first fragment so nonstop lunch-rush speech still flushes. */
  maxBatchMs?: number;
  /** Optional character ceiling that triggers an immediate flush before the batch grows too large. */
  maxChars?: number;
  makeId?: () => string;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  /** Notifies UI when the quiet flush deadline changes (epoch ms) or clears (null). */
  onDeadline?: (deadlineMs: number | null) => void;
  /** Debug trace: timer arming and flush reasons. */
  onDebug?: (event: string) => void;
}

function browserId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `batch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanSpeech(text: string) {
  return text.trim().replace(/\s+/g, " ");
}

/** Final phrases accumulate while the browser's current hypothesis is replaceable. */
export class LiveTranscript {
  private finals: string[] = [];
  private interim = "";

  appendFinal(text: string) {
    const clean = cleanSpeech(text);
    if (clean) this.finals.push(clean);
    this.interim = "";
    return this.value;
  }

  replaceInterim(text: string) {
    this.interim = cleanSpeech(text);
    return this.value;
  }

  clear() {
    this.finals = [];
    this.interim = "";
  }

  get value() {
    return [...this.finals, this.interim].filter(Boolean).join(" ");
  }
}

/**
 * Collects final Web Speech fragments, while any detected speech activity moves
 * the single quiet deadline forward. It never emits interim text.
 */
export class TranscriptBatcher {
  private readonly onBatch: BatcherOptions["onBatch"];
  private readonly quietMs: number;
  private readonly adaptive: boolean;
  private readonly maxBatchMs: number | undefined;
  private readonly maxChars: number | undefined;
  private readonly makeId: () => string;
  private readonly now: () => number;
  private readonly setTimer: NonNullable<BatcherOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<BatcherOptions["clearTimer"]>;
  private readonly onDeadline: (deadlineMs: number | null) => void;
  private readonly debug: (event: string) => void;
  private fragments: string[] = [];
  private clips: string[] = [];
  private lowConfidence = false;
  private incomplete = false;
  private timer: Timer | null = null;
  private maxTimer: Timer | null = null;
  private generation = 0;
  private maxGeneration = 0;
  private armedAt = 0;
  private held = false;
  private limitReached = false;
  private disposed = false;

  constructor(options: BatcherOptions) {
    this.onBatch = options.onBatch;
    this.quietMs = options.quietMs ?? QUIET_MS;
    this.adaptive = options.adaptive === true;
    this.maxBatchMs = options.maxBatchMs;
    this.maxChars = options.maxChars;
    this.makeId = options.makeId ?? browserId;
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
    this.onDeadline = options.onDeadline ?? (() => undefined);
    this.debug = options.onDebug ?? (() => undefined);
  }

  markMissingClip() {
    if (this.disposed) return;
    this.incomplete = true;
    // A missing first clip belongs only to this quiet window, even if no text follows.
    this.schedule();
  }

  addFinal(text: string, lowConfidence = false, clipId?: string) {
    if (this.disposed) return;
    const clean = cleanSpeech(text);
    if (!clean) return;
    this.fragments.push(clean);
    if (clipId) this.clips.push(clipId);
    if (lowConfidence) this.lowConfidence = true;
    this.armMaxTimer();
    if (this.maxChars && this.bufferedChars() >= this.maxChars) {
      if (this.held) this.limitReached = true;
      else this.flush("max chars");
      return;
    }
    this.activity();
  }

  /**
   * Text recovered from an ended or stalled session (not new speech): buffer it
   * without moving the quiet deadline; arm the timer only if none is running.
   */
  addRecovered(text: string, clipId?: string) {
    if (this.disposed) return;
    const clean = cleanSpeech(text);
    if (!clean) return;
    this.fragments.push(clean);
    if (clipId) this.clips.push(clipId);
    this.armMaxTimer();
    if (this.maxChars && this.bufferedChars() >= this.maxChars) {
      if (this.held) this.limitReached = true;
      else this.flush("max chars");
      return;
    }
    if (this.timer === null) this.schedule();
  }

  /** Any speech result (interim or final) restarts the quiet window. */
  activity() {
    if (this.disposed) return;
    this.schedule();
  }

  /** Hold automatic boundaries throughout speech and ordered delivery of its transcript. */
  setHeld(held: boolean) {
    if (this.disposed || this.held === held) return;
    this.held = held;
    if (held) {
      this.cancelQuietTimer();
    } else if (this.limitReached) {
      this.flush("deferred limit");
    } else if ((this.fragments.length > 0 || this.incomplete) && this.timer === null) {
      this.schedule();
    }
  }

  flush(reason = "manual") {
    if (reason === "manual" && this.held) {
      this.limitReached = true;
      return null;
    }
    if (this.disposed || this.fragments.length === 0) {
      this.cancelTimers();
      this.incomplete = false;
      this.limitReached = false;
      if (!this.disposed) this.debug(`flush(${reason}) skipped: empty buffer`);
      return null;
    }
    this.debug(`flush(${reason}) ${this.fragments.length} fragments`);
    this.cancelTimers();
    this.limitReached = false;
    const transcript = this.fragments.join(" ");
    const incomplete = this.incomplete;
    const lowConfidence = this.lowConfidence || incomplete;
    this.incomplete = false;
    this.fragments = [];
    this.lowConfidence = false;
    const batch: TranscriptBatch = {
      id: this.makeId(),
      ...(this.clips.length ? { clips: this.clips.slice(0, 100) } : {}),
      transcript,
      createdAt: new Date(this.now()).toISOString(),
      ...(lowConfidence ? { lowConfidence: true } : {}),
      ...(incomplete ? { incomplete: true } : {}),
    };
    this.clips = [];
    this.onBatch(batch);
    return batch;
  }

  stop() {
    return this.flush("mic stopped");
  }

  dispose() {
    this.disposed = true;
    this.clips = [];
    this.fragments = [];
    this.lowConfidence = false;
    this.cancelTimers();
  }

  private bufferedChars() {
    return this.fragments.reduce((sum, frag) => sum + frag.length, Math.max(0, this.fragments.length - 1));
  }

  private armMaxTimer() {
    if (!this.maxBatchMs || this.maxTimer !== null) return;
    const current = ++this.maxGeneration;
    this.maxTimer = this.setTimer(() => {
      if (this.disposed || current !== this.maxGeneration) return;
      this.maxTimer = null;
      if (this.held) { this.limitReached = true; return; }
      this.flush(`${Math.round(this.maxBatchMs! / 1000)}s max window`);
    }, this.maxBatchMs);
  }

  private schedule() {
    this.cancelQuietTimer();
    if (this.held) return;
    const delay = this.adaptive && this.fragments.length > 0
      ? adaptiveQuietMs(this.fragments.join(" "), this.quietMs)
      : this.quietMs;
    const current = ++this.generation;
    this.timer = this.setTimer(() => {
      if (this.disposed || current !== this.generation) return;
      this.timer = null;
      this.onDeadline(null);
      this.flush(`${(delay / 1000).toFixed(delay % 1000 ? 1 : 0)}s quiet`);
    }, delay);
    if (this.fragments.length > 0) this.onDeadline(this.now() + delay);
    if (this.armedAt === 0 || this.now() - this.armedAt > 3000) {
      this.armedAt = this.now();
      this.debug(`quiet timer reset (${(delay / 1000).toFixed(delay % 1000 ? 1 : 0)}s), ${this.fragments.length} fragments`);
    }
  }

  private cancelQuietTimer() {
    this.generation++;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.onDeadline(null);
  }

  private cancelTimers() {
    this.cancelQuietTimer();
    this.maxGeneration++;
    if (this.maxTimer !== null) {
      this.clearTimer(this.maxTimer);
      this.maxTimer = null;
    }
  }
}

/** Callback results can be repeated by Chromium; indexes reset for each restart. */
export class RecognitionResultDeduper {
  private cycle = 0;
  private seen = new Set<string>();

  restart() {
    this.cycle++;
    this.seen.clear();
  }

  accept(index: number, transcript: string) {
    const key = `${this.cycle}:${index}:${transcript.trim()}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}
