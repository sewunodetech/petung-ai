import { prepareSilero } from "./silero-download";

export type SileroStatus = "loading" | "active" | "fallback";
type Frame = { level: number; pcm: Float32Array; at: number };

/** Keep original PCM for Whisper, even when inference fails mid-utterance. */
export class SileroStream {
  private worker?: Worker;
  private pending: Frame[] = [];
  private ready = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly consume: (frame: Frame, probability?: number) => void,
    private readonly status: (value: SileroStatus) => void,
    create = () => new Worker("/silero-worker.js?v=2", { type: "module" }),
    load = () => prepareSilero(() => {}),
  ) {
    this.status("loading");
    try {
      const worker = this.worker = create();
      worker.onerror = worker.onmessageerror = () => this.fail();
      worker.onmessage = ({ data }) => {
        if (!this.worker) return;
        clearTimeout(this.timer);
        if (data === "ready" && !this.ready) {
          this.ready = true;
          this.status("active");
          return;
        }
        if (!Number.isFinite(data) || data < 0 || data > 1 || !this.pending.length) return this.fail();
        this.consume(this.pending.shift()!, data);
        if (this.pending.length) this.send();
      };
      void load().then(buffers => {
        if (this.worker !== worker) return;
        // Clone instead of transferring so a mic restart can reuse both buffers.
        worker.postMessage(buffers);
        this.timer = setTimeout(() => this.fail(), 30_000);
      }).catch(() => { if (this.worker === worker) this.fail(); });
    } catch {
      this.fail();
    }
  }

  push(frame: Frame) {
    if (!this.ready) return this.consume(frame);
    this.pending.push(frame);
    // Never let a slow device accumulate an unbounded queue of speech.
    if (this.pending.length > 16) return this.fail();
    if (this.pending.length === 1) this.send();
  }

  private send() {
    try {
      this.timer = setTimeout(() => this.fail(), 600);
      this.worker!.postMessage(this.pending[0].pcm);
    } catch {
      this.fail();
    }
  }

  private fail() {
    this.stop();
    this.status("fallback");
  }

  stop() {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    for (const frame of this.pending.splice(0)) this.consume(frame);
  }
}
