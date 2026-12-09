/**
 * Uploads utterance audio with up to `concurrency` requests in flight while
 * delivering texts strictly in recording order. Each utterance is retried once;
 * a 429 waits for Retry-After before that retry.
 */

export interface UploadResult { text: string; latencyMs: number; attempts: number; provider?: string; lowConfidence?: boolean }

interface QueueOptions {
  transcribe: (audio: Blob) => Promise<{ text: string; provider?: string; fallback?: boolean; lowConfidence?: boolean }>;
  onText: (text: string, result: UploadResult) => void;
  onError: (message: string) => void;
  /** Non-fatal notice, e.g. rate limited and retrying. */
  onNotice?: (message: string) => void;
  /** Pending count changed (0 = idle). */
  onPending?: (pending: number) => void;
  onProvider?: (provider: string, fallback: boolean) => void;
  onDebug?: (event: string) => void;
  concurrency?: number;
  now?: () => number;
  retryDelayMs?: number;
  /** Maximum attempts per utterance (default 2). */
  maxAttempts?: number;
  /** A result identical to the previous one within this window is treated as a re-send. */
  duplicateWindowMs?: number;
  wait?: (ms: number) => Promise<void>;
}

type Outcome = { text: string; result: UploadResult } | null;

const NO_SPEECH = "Suara tidak terdeteksi.";

export class UtteranceQueue {
  private pending = 0;
  private active = 0;
  private seq = 0;
  private closed = false;
  private waiting: Array<() => void> = [];
  /** Delivery chain: resolves each utterance's outcome in push order. */
  private delivered: Promise<void> = Promise.resolve();
  /** Utterance ids already delivered: each recording reaches onText at most once. */
  private deliveredIds = new Set<number>();
  private lastText = "";
  private lastTextAt = 0;

  constructor(private readonly o: QueueOptions) {}

  get size() { return this.pending; }

  push(audio: Blob) {
    if (this.closed) return this.delivered;
    const n = ++this.seq;
    const recordedAt = (this.o.now ?? Date.now)();
    this.pending++;
    this.o.onPending?.(this.pending);
    const outcome = this.slot().then(async () => {
      try { return await this.run(audio, n); } finally { this.release(); }
    });
    this.delivered = this.delivered.then(async () => {
      const done = await outcome;
      if (done && !this.closed) this.deliver(n, done, recordedAt);
      this.pending--;
      this.o.onPending?.(this.pending);
    });
    return this.delivered;
  }

  /** Resolves when every queued upload has been delivered or failed. */
  drain() { return this.delivered; }

  close() { this.closed = true; }

  private deliver(n: number, done: NonNullable<Outcome>, recordedAt: number) {
    const key = done.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (this.deliveredIds.has(n)) {
      this.o.onDebug?.(`utterance #${n} dropped: already delivered`);
      return;
    }
    this.deliveredIds.add(n);
    if (key && key === this.lastText && recordedAt - this.lastTextAt < (this.o.duplicateWindowMs ?? 1200)) {
      this.o.onDebug?.(`utterance #${n} dropped: same text as previous "${done.text.slice(0, 40)}"`);
      return;
    }
    this.lastText = key;
    this.lastTextAt = recordedAt;
    this.o.onDebug?.(`utterance #${n} delivered`);
    this.o.onText(done.text, done.result);
  }

  private slot() {
    if (this.active < (this.o.concurrency ?? 3)) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => this.waiting.push(() => { this.active++; resolve(); }));
  }

  private release() {
    this.active--;
    this.waiting.shift()?.();
  }

  private async run(audio: Blob, n: number): Promise<Outcome> {
    const now = this.o.now ?? Date.now;
    const wait = this.o.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const started = now();
    let lastError = "";
    const maxAttempts = Math.max(1, this.o.maxAttempts ?? 2);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.closed) return null;
      try {
        this.o.onDebug?.(`upload #${n} try ${attempt} ${Math.round(audio.size / 1024)}KB`);
        const res = await this.o.transcribe(audio);
        const latencyMs = now() - started;
        if (res.provider) this.o.onProvider?.(res.provider, !!res.fallback);
        this.o.onDebug?.(`upload #${n} ok ${latencyMs}ms via ${res.provider ?? "?"}${res.fallback ? " (fallback)" : ""} "${res.text.slice(0, 40)}"`);
        const text = res.text.trim();
        return text ? { text, result: { text, latencyMs, attempts: attempt, provider: res.provider, ...(res.lowConfidence ? { lowConfidence: true } : {}) } } : null;
      } catch (cause) {
        const error = cause as Error & { status?: number; retryAfterMs?: number };
        lastError = error.message || "Transkripsi gagal";
        if (lastError === NO_SPEECH) {
          this.o.onDebug?.(`upload #${n} empty ${now() - started}ms`);
          return null;
        }
        this.o.onDebug?.(`upload #${n} failed${error.status ? ` ${error.status}` : ""}: ${lastError}`);
        if (attempt < maxAttempts) {
          if (error.status === 429) {
            const delay = error.retryAfterMs ?? 2000;
            this.o.onNotice?.(`Transkripsi dibatasi sementara, mencoba lagi dalam ${Math.ceil(delay / 1000)} detik…`);
            await wait(delay);
          } else {
            const baseDelay = this.o.retryDelayMs ?? 800;
            await wait(baseDelay * attempt);
          }
        }
      }
    }
    if (!this.closed) this.o.onError(`Transkripsi gagal: ${lastError}`);
    return null;
  }
}
