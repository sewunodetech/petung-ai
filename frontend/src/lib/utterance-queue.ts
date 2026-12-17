/**
 * Uploads utterance audio with up to `concurrency` requests in flight while
 * delivering texts strictly in recording order. Retries share a deadline per clip;
 * a 429 waits for Retry-After before that retry.
 */

export interface UploadResult { text: string; latencyMs: number; attempts: number; provider?: string; lowConfidence?: boolean; clipId?: string }

interface QueueOptions {
  transcribe: (audio: Blob, signal: AbortSignal) => Promise<{ text: string; ignored?: boolean; provider?: string; fallback?: boolean; lowConfidence?: boolean; clipId?: string }>;
  onText: (text: string, result: UploadResult) => void;
  /** Delivered in recording order, only after a clip has no usable result. */
  onMissingClip?: () => void;
  onError: (message: string, status?: number) => void;
  /** Non-fatal notice, e.g. rate limited and retrying. */
  onNotice?: (message: string) => void;
  /** Pending count changed (0 = idle). */
  onPending?: (pending: number) => void;
  onProvider?: (provider: string, fallback: boolean) => void;
  onDebug?: (event: string) => void;
  concurrency?: number;
  /** Includes time waiting for an upload slot and retry delays. */
  deadlineMs?: number;
  now?: () => number;
  retryDelayMs?: number;
  /** Maximum attempts per utterance (default 2). */
  maxAttempts?: number;
  /** A result identical to the previous one within this window is treated as a re-send. */
  duplicateWindowMs?: number;
  wait?: (ms: number) => Promise<void>;
}

type Delivery = { text: string; result: UploadResult };
type Outcome = Delivery | "ignored" | null;

const NO_SPEECH = "Suara tidak terdeteksi.";

export class UtteranceQueue {
  private pending = 0;
  private active = 0;
  private seq = 0;
  private closed = false;
  private waiting: Array<() => void> = [];
  /** Delivery chain: resolves each utterance's outcome in push order. */
  private delivered: Promise<void> = Promise.resolve();
  private readonly lifetime = new AbortController();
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
      try {
        return await this.run(audio, n, recordedAt);
      } catch {
        // Unexpected setup/retry failures must not poison the delivery chain.
        if (!this.closed) this.o.onError("Transkripsi gagal. Periksa ucapan terakhir.");
        return null;
      } finally {
        this.release();
      }
    });
    this.delivered = this.delivered.then(async () => {
      const done = await outcome;
      try {
        if (!this.closed) {
          if (!done) this.o.onMissingClip?.();
          else if (done !== "ignored") this.deliver(n, done, recordedAt);
        }
      } finally {
        this.pending--;
        this.o.onPending?.(this.pending);
      }
    });
    return this.delivered;
  }

  /** Resolves when every queued upload has been delivered or failed. */
  drain() { return this.delivered; }

  close() { this.closed = true; this.lifetime.abort(); }

  private deliver(n: number, done: Delivery, recordedAt: number) {
    const key = done.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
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

  private async run(audio: Blob, n: number, recordedAt: number): Promise<Outcome> {
    const now = this.o.now ?? Date.now;
    const wait = this.o.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const deadline = recordedAt + (this.o.deadlineMs ?? 30_000);
    let status: number | undefined;
    let lastError = "";
    const maxAttempts = Math.max(1, this.o.maxAttempts ?? 2);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.closed) return null;
      const remaining = deadline - now();
      if (remaining <= 0) {
        lastError = "Waktu transkripsi habis. Periksa ucapan yang terlewat.";
        status = 504;
        break;
      }
      // Older WebViews support AbortController but lack AbortSignal.any/timeout.
      const controller = new AbortController();
      const abort = () => controller.abort();
      const timer = setTimeout(abort, remaining);
      this.lifetime.signal.addEventListener("abort", abort, { once: true });
      try {
        this.o.onDebug?.(`upload #${n} try ${attempt} ${Math.round(audio.size / 1024)}KB`);
        const res = await this.o.transcribe(audio, controller.signal);
        if (this.closed) return null;
        const latencyMs = now() - recordedAt;
        if (res.provider) this.o.onProvider?.(res.provider, !!res.fallback);
        this.o.onDebug?.(`upload #${n} ok ${latencyMs}ms via ${res.provider ?? "?"}${res.fallback ? " (fallback)" : ""} "${res.text.slice(0, 40)}"`);
        const text = res.text.trim();
        if (!text && res.ignored) return "ignored";
        return text ? { text, result: { text, latencyMs, attempts: attempt, provider: res.provider, ...(res.clipId ? { clipId: res.clipId } : {}), ...(res.lowConfidence ? { lowConfidence: true } : {}) } } : null;
      } catch (cause) {
        const error = cause as Error & { status?: number; retryAfterMs?: number };
        if (this.closed) return null;
        if (controller.signal.aborted) {
          lastError = "Waktu transkripsi habis. Periksa ucapan yang terlewat.";
          status = 504;
          break;
        }
        status = error.status;
        lastError = error.message || "Transkripsi gagal";
        if (lastError === NO_SPEECH) {
          this.o.onDebug?.(`upload #${n} empty ${now() - recordedAt}ms`);
          return null;
        }
        this.o.onDebug?.(`upload #${n} failed${error.status ? ` ${error.status}` : ""}: ${lastError}`);
        if ((status && status < 500 && status !== 429 && status !== 408) || /belum dikonfigurasi/i.test(lastError)) break;
        if (attempt < maxAttempts) {
          if (error.status === 429) {
            const delay = error.retryAfterMs ?? 2000;
            if (now() + delay >= deadline) break;
            this.o.onNotice?.(`Transkripsi dibatasi sementara, mencoba lagi dalam ${Math.ceil(delay / 1000)} detik…`);
            await wait(delay);
          } else {
            const baseDelay = this.o.retryDelayMs ?? 800;
            await wait(baseDelay * attempt);
          }
        }
      } finally {
        clearTimeout(timer);
        this.lifetime.signal.removeEventListener("abort", abort);
      }
    }
    if (!this.closed) this.o.onError(`Transkripsi gagal: ${lastError}`, status);
    return null;
  }
}
