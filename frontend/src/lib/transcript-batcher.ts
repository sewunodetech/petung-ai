/** Catat Seharian sends a batch after this long with no speech results. */
export const QUIET_MS = 10_000;
export const QUIET_SECONDS = QUIET_MS / 1000;

export interface TranscriptBatch {
  id: string;
  transcript: string;
  createdAt: string;
  lowConfidence?: boolean;
}

type Timer = ReturnType<typeof setTimeout>;

interface BatcherOptions {
  onBatch: (batch: TranscriptBatch) => void;
  quietMs?: number;
  /** Optional hard upper bound from first fragment so nonstop lunch-rush speech still flushes. */
  maxBatchMs?: number;
  /** Optional character ceiling that triggers an immediate flush before the batch grows too large. */
  maxChars?: number;
  makeId?: () => string;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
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
  private readonly maxBatchMs: number | undefined;
  private readonly maxChars: number | undefined;
  private readonly makeId: () => string;
  private readonly now: () => number;
  private readonly setTimer: NonNullable<BatcherOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<BatcherOptions["clearTimer"]>;
  private readonly debug: (event: string) => void;
  private fragments: string[] = [];
  private lowConfidence = false;
  private timer: Timer | null = null;
  private maxTimer: Timer | null = null;
  private generation = 0;
  private maxGeneration = 0;
  private armedAt = 0;
  private disposed = false;

  constructor(options: BatcherOptions) {
    this.onBatch = options.onBatch;
    this.quietMs = options.quietMs ?? QUIET_MS;
    this.maxBatchMs = options.maxBatchMs;
    this.maxChars = options.maxChars;
    this.makeId = options.makeId ?? browserId;
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
    this.debug = options.onDebug ?? (() => undefined);
  }

  addFinal(text: string, lowConfidence = false) {
    if (this.disposed) return;
    const clean = cleanSpeech(text);
    if (!clean) return;
    this.fragments.push(clean);
    if (lowConfidence) this.lowConfidence = true;
    this.armMaxTimer();
    if (this.maxChars && this.bufferedChars() >= this.maxChars) {
      this.flush("max chars");
      return;
    }
    this.activity();
  }

  /**
   * Text recovered from an ended or stalled session (not new speech): buffer it
   * without moving the quiet deadline; arm the timer only if none is running.
   */
  addRecovered(text: string) {
    if (this.disposed) return;
    const clean = cleanSpeech(text);
    if (!clean) return;
    this.fragments.push(clean);
    this.armMaxTimer();
    if (this.maxChars && this.bufferedChars() >= this.maxChars) {
      this.flush("max chars");
      return;
    }
    if (this.timer === null) this.schedule();
  }

  /** Any speech result (interim or final) restarts the quiet window. */
  activity() {
    if (this.disposed) return;
    this.schedule();
  }

  flush(reason = "manual") {
    if (this.disposed || this.fragments.length === 0) {
      if (!this.disposed) this.debug(`flush(${reason}) skipped: empty buffer`);
      return null;
    }
    this.debug(`flush(${reason}) ${this.fragments.length} fragments`);
    this.cancelTimers();
    const transcript = this.fragments.join(" ");
    const lowConfidence = this.lowConfidence;
    this.fragments = [];
    this.lowConfidence = false;
    const batch: TranscriptBatch = {
      id: this.makeId(),
      transcript,
      createdAt: new Date(this.now()).toISOString(),
      ...(lowConfidence ? { lowConfidence: true } : {}),
    };
    this.onBatch(batch);
    return batch;
  }

  stop() {
    return this.flush("mic stopped");
  }

  dispose() {
    this.disposed = true;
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
      this.flush(`${Math.round(this.maxBatchMs! / 1000)}s max window`);
    }, this.maxBatchMs);
  }

  private schedule() {
    this.cancelQuietTimer();
    const current = ++this.generation;
    this.timer = this.setTimer(() => {
      if (this.disposed || current !== this.generation) return;
      this.timer = null;
      this.flush(`${Math.round(this.quietMs / 1000)}s quiet`);
    }, this.quietMs);
    if (this.armedAt === 0 || this.now() - this.armedAt > 5000) {
      this.armedAt = this.now();
      this.debug(`quiet timer reset (${Math.round(this.quietMs / 1000)}s), ${this.fragments.length} fragments`);
    }
  }

  private cancelQuietTimer() {
    this.generation++;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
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
