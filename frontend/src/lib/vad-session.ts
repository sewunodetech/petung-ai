import { UtteranceQueue } from "./utterance-queue";
import { VadRecorder, type VadRecorderOptions } from "./vad-recorder";

type QueueOptions = ConstructorParameters<typeof UtteranceQueue>[0];
type Capture = Pick<VadRecorder, "start" | "stop">;

interface SessionOptions {
  continuous: boolean;
  noisyMode: boolean;
  onSilero?: VadRecorderOptions["onSilero"];
  onNoiseDiscarded?: () => void;
  queue: Omit<QueueOptions, "onPending">;
  onHold: (held: boolean) => void;
  onPending: (count: number) => void;
  onClip?: () => void;
  onRecovering: (recovering: boolean) => void;
  onFailure: (message: string) => void;
  onSingle: () => void;
  onLevel?: (level: number) => void;
  createRecorder?: (options: VadRecorderOptions) => Capture;
}

/** One microphone lifetime. A capture restart retains the same ordered upload queue. */
export class VadSession {
  private readonly queue: UtteranceQueue;
  private recorder?: Capture;
  private speaking = false;
  private closing = false;
  private finished?: Promise<void>;
  private transition: Promise<void> = Promise.resolve();
  private restarts = 0;
  private lastRestart = 0;

  constructor(private readonly options: SessionOptions) {
    this.queue = new UtteranceQueue({
      ...options.queue,
      onPending: (count) => {
        options.onPending(count);
        options.onHold(this.speaking || count > 0);
      },
    });
  }

  start() {
    this.transition = this.open();
    return this.transition;
  }

  private async open() {
    const o = this.options;
    const create = o.createRecorder ?? ((opts) => new VadRecorder(opts));
    let reportedGap = false;
    const markGap = () => {
      if (this.recorder !== recorder || this.closing || reportedGap) return;
      reportedGap = true;
      o.queue.onMissingClip?.();
    };
    const recorder = create({
      noisyMode: o.noisyMode,
      onSilero: o.onSilero,
      onNoiseDiscarded: o.onNoiseDiscarded,
      onDebug: o.queue.onDebug,
      onLevel: o.onLevel,
      onSpeechStart: () => {
        if (this.recorder !== recorder || this.closing) return;
        this.speaking = true;
        o.onHold(true);
      },
      onSpeechEnd: () => {
        if (this.recorder !== recorder) return;
        this.speaking = false;
        o.onHold(this.queue.size > 0);
      },
      onUtterance: (audio) => {
        if (this.recorder !== recorder) return;
        o.onClip?.();
        void this.queue.push(audio);
        if (!o.continuous && !this.closing) o.onSingle();
      },
      onCaptureGap: markGap,
      onCaptureError: (message) => {
        markGap();
        if (this.closing || this.recorder !== recorder) return;
        this.transition = this.transition.then(async () => {
          if (this.closing || this.recorder !== recorder) return;
          if (Date.now() - this.lastRestart > 60_000) this.restarts = 0;
          if (!o.continuous || this.restarts >= 2) {
            o.onFailure(message);
            return;
          }
          this.lastRestart = Date.now();
          this.restarts++;
          o.onRecovering(true);
          await this.release();
          if (this.closing) return;
          await this.open();
          if (!this.closing) o.onRecovering(false);
        }).catch(() => { if (!this.closing) o.onFailure(message); });
      },
    });
    this.recorder = recorder;
    await recorder.start();
  }

  private async release() {
    // stop() may synchronously or asynchronously emit a final partial clip.
    await this.recorder?.stop().catch(() => this.options.queue.onDebug?.("mic stop failed"));
    this.recorder = undefined;
    this.speaking = false;
    this.options.onHold(this.queue.size > 0);
  }

  stop() {
    this.closing = true;
    this.finished ??= this.transition.catch(() => undefined).then(async () => {
      await this.release();
      await this.queue.drain();
      this.queue.close();
    });
    return this.finished;
  }

  dispose() {
    this.queue.close();
    void this.stop();
  }
}
