/** Uploads utterance audio one at a time, in order, retrying each once. */

export interface UploadResult { text: string; latencyMs: number; attempts: number }

interface QueueOptions {
  transcribe: (audio: Blob) => Promise<{ text: string }>;
  onText: (text: string, result: UploadResult) => void;
  onError: (message: string) => void;
  /** Pending count changed (0 = idle). */
  onPending?: (pending: number) => void;
  onDebug?: (event: string) => void;
  now?: () => number;
  retryDelayMs?: number;
  wait?: (ms: number) => Promise<void>;
}

const NO_SPEECH = "Suara tidak terdeteksi.";

export class UtteranceQueue {
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;
  private seq = 0;
  private closed = false;

  constructor(private readonly o: QueueOptions) {}

  get size() { return this.pending; }

  push(audio: Blob) {
    if (this.closed) return this.chain;
    const n = ++this.seq;
    this.pending++;
    this.o.onPending?.(this.pending);
    this.chain = this.chain.then(() => this.run(audio, n)).finally(() => {
      this.pending--;
      this.o.onPending?.(this.pending);
    });
    return this.chain;
  }

  /** Resolves when every queued upload has settled. */
  drain() { return this.chain; }

  close() { this.closed = true; }

  private async run(audio: Blob, n: number) {
    const now = this.o.now ?? Date.now;
    const wait = this.o.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const started = now();
    let lastError = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (this.closed) return;
      try {
        this.o.onDebug?.(`upload #${n} try ${attempt} ${Math.round(audio.size / 1024)}KB`);
        const { text } = await this.o.transcribe(audio);
        const latencyMs = now() - started;
        this.o.onDebug?.(`upload #${n} ok ${latencyMs}ms "${text.slice(0, 40)}"`);
        if (!this.closed && text.trim()) this.o.onText(text.trim(), { text: text.trim(), latencyMs, attempts: attempt });
        return;
      } catch (cause) {
        lastError = (cause as Error).message || "Transkripsi gagal";
        if (lastError === NO_SPEECH) {
          this.o.onDebug?.(`upload #${n} empty ${now() - started}ms`);
          return;
        }
        this.o.onDebug?.(`upload #${n} failed: ${lastError}`);
        if (attempt === 1) await wait(this.o.retryDelayMs ?? 800);
      }
    }
    if (!this.closed) this.o.onError(`Transkripsi gagal: ${lastError}`);
  }
}
