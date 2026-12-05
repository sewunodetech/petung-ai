import { LiveTranscript, RecognitionResultDeduper } from "./transcript-batcher";

export interface SRAlt { transcript: string }
export interface SRResult { isFinal: boolean; 0: SRAlt }
export interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
export interface SR {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SREvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onspeechstart: (() => void) | null;
  onsoundstart: (() => void) | null;
  start(): void;
  stop(): void;
}
export type SRCtor = new () => SR;

type Timer = ReturnType<typeof setTimeout>;

export interface RecognizerOptions {
  Ctor: SRCtor;
  continuous: boolean;
  lang?: string;
  /** Whole running text: accumulated finals plus the replaceable interim tail. */
  onText: (live: string, interim: string) => void;
  /** A finalized phrase (also fired when a pending interim is promoted on end). */
  onFinal: (text: string) => void;
  /** Any speech evidence: interim or final result, speech or sound start. */
  onActivity: () => void;
  onError: (message: string) => void;
  /** Recognition fully stopped and will not restart. */
  onEnd: () => void;
  restartDelayMs?: number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}

/**
 * Keeps Web Speech alive for continuous capture. Browsers end a recognition
 * session after a phrase or a no-speech timeout; this restarts it immediately
 * and keeps one growing transcript across restarts.
 */
export class ContinuousRecognizer {
  readonly live = new LiveTranscript();
  private readonly o: RecognizerOptions;
  private readonly setTimer: NonNullable<RecognizerOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<RecognizerOptions["clearTimer"]>;
  private readonly deduper = new RecognitionResultDeduper();
  private sr: SR | null = null;
  private want = false;
  private ended = true;
  private interim = "";
  private restartTimer: Timer | null = null;
  private stopTimer: Timer | null = null;
  private failures = 0;

  constructor(options: RecognizerOptions) {
    this.o = options;
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  }

  get active() { return !this.ended; }

  start() {
    if (this.want) return;
    this.want = true;
    this.ended = false;
    this.failures = 0;
    this.open();
  }

  stop() {
    this.want = false;
    this.cancelRestart();
    const sr = this.sr;
    if (!sr) return this.finish();
    try { sr.stop(); } catch { this.sr = null; return this.finish(); }
    this.stopTimer = this.setTimer(() => {
      if (this.sr !== sr) return;
      this.sr = null;
      this.promoteInterim();
      this.finish();
    }, 2000);
  }

  /** Stop without callbacks (unmount). */
  dispose() {
    this.want = false;
    this.ended = true;
    this.cancelRestart();
    if (this.stopTimer) this.clearTimer(this.stopTimer);
    const sr = this.sr;
    this.sr = null;
    try { sr?.stop(); } catch { /* ignore */ }
  }

  clear() {
    this.live.clear();
    this.interim = "";
    this.emit();
  }

  private open() {
    this.restartTimer = null;
    if (!this.want) return;
    const sr = new this.o.Ctor();
    this.deduper.restart();
    sr.lang = this.o.lang ?? "id-ID";
    sr.continuous = this.o.continuous;
    sr.interimResults = true;
    const current = () => this.sr === sr;
    const activity = () => { if (current()) this.o.onActivity(); };
    sr.onspeechstart = activity;
    sr.onsoundstart = activity;
    sr.onresult = (event) => {
      if (!current()) return;
      this.failures = 0;
      let heard = false;
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        const text = result[0].transcript.trim();
        if (text) heard = true;
        if (result.isFinal && text && this.deduper.accept(index, text)) {
          this.live.appendFinal(text);
          this.o.onFinal(text);
        }
      }
      let next = "";
      for (let index = 0; index < event.results.length; index++) {
        if (!event.results[index].isFinal) next += ` ${event.results[index][0].transcript}`;
      }
      this.interim = next.trim().replace(/\s+/g, " ");
      if (heard) this.o.onActivity();
      this.emit();
    };
    sr.onerror = (event) => {
      if (!current()) return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        this.want = false;
        this.o.onError("Izin mikrofon ditolak. Pakai ketik manual.");
      } else if (event.error === "network" || event.error === "audio-capture") {
        this.failures++;
        if (this.failures >= 5) {
          this.want = false;
          this.o.onError("Suara tidak tertangkap, coba lagi.");
        }
      }
      // no-speech / aborted: onend follows and restarts.
    };
    sr.onend = () => {
      if (!current()) return;
      this.sr = null;
      if (this.stopTimer) { this.clearTimer(this.stopTimer); this.stopTimer = null; }
      // Chrome can end a session with an un-finalized hypothesis; keep it.
      this.promoteInterim();
      if (this.o.continuous && this.want) {
        this.restartTimer = this.setTimer(() => this.open(), this.o.restartDelayMs ?? 100);
        return;
      }
      this.want = false;
      this.finish();
    };
    this.sr = sr;
    try {
      sr.start();
    } catch {
      this.sr = null;
      this.failures++;
      if (this.o.continuous && this.want && this.failures < 5) {
        this.restartTimer = this.setTimer(() => this.open(), 300);
        return;
      }
      this.want = false;
      this.o.onError("Mikrofon tidak bisa dimulai. Coba lagi.");
      this.finish();
    }
  }

  private promoteInterim() {
    const pending = this.interim;
    this.interim = "";
    if (pending) {
      this.live.appendFinal(pending);
      this.o.onFinal(pending);
    }
    this.emit();
  }

  private emit() {
    this.o.onText(this.live.replaceInterim(this.interim), this.interim);
  }

  private finish() {
    if (this.ended) return;
    this.ended = true;
    this.o.onEnd();
  }

  private cancelRestart() {
    if (this.restartTimer) this.clearTimer(this.restartTimer);
    this.restartTimer = null;
  }
}
