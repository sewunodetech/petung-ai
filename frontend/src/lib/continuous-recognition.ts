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
  onstart?: (() => void) | null;
  onaudiostart?: (() => void) | null;
  abort?: () => void;
  start(): void;
  stop(): void;
}
export type SRCtor = new () => SR;
export type RecognitionState = "stopped" | "starting" | "waiting" | "listening" | "recovering";

type Timer = ReturnType<typeof setTimeout>;

export interface RecognizerOptions {
  Ctor: SRCtor;
  continuous: boolean;
  /** Browser session mode may differ from the app's continuous capture intent. */
  sessionContinuous?: boolean;
  lang?: string;
  /** Whole running text: accumulated finals plus the replaceable interim tail. */
  onText: (live: string, interim: string) => void;
  /** A finalized phrase (also fired when a pending interim is promoted on end). */
  /** `recovered` = interim promoted on end/watchdog, not a new speech result. */
  onFinal: (text: string, recovered?: boolean) => void;
  /** A speech result arrived (interim or final). Session lifecycle events never fire this. */
  onActivity: () => void;
  onError: (message: string) => void;
  /** Recognition fully stopped and will not restart. */
  onEnd: () => void;
  onState?: (state: RecognitionState) => void;
  restartDelayMs?: number;
  /** Restart when transcript content has not progressed for this long. */
  watchdogMs?: number;
  /** Allow the recognition service to initialize before its first text result. */
  startupTimeoutMs?: number;
  /** Safety restart for a session with no pending text and no events at all. */
  idleTimeoutMs?: number;
  /** Debug trace: recognition events, errors and restarts. */
  onDebug?: (event: string, stats: RecognizerStats) => void;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}

/** iOS speech sessions can stop returning results after forced rapid restarts. */
export function recognitionPlatformOptions(device: { userAgent: string; platform: string; maxTouchPoints: number }) {
  const ios = /iPad|iPhone|iPod/.test(device.userAgent)
    || (device.platform === "MacIntel" && device.maxTouchPoints > 1);
  return ios ? { sessionContinuous: false, restartDelayMs: 500, watchdogMs: 30_000 } : {};
}

export interface RecognizerStats { sessions: number; restarts: number; errors: number; watchdogs: number; results: number }

const norm = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Drops the part of `text` that repeats the tail of `recovered` (an interim
 * phrase kept when a session was ended or replaced). Returns the new words
 * only; "" if `text` is wholly a repeat. A one-word overlap counts only when
 * the recovered phrase is itself one word, so coincidental repeats survive.
 */
export function stripRecoveredOverlap(recovered: string, text: string) {
  const prev = recovered.split(/\s+/).map(norm).filter(Boolean);
  const words = text.trim().split(/\s+/).filter(Boolean);
  const next = words.map(norm);
  for (let k = Math.min(prev.length, next.length); k >= 1; k--) {
    if (k === 1 && prev.length > 1) break;
    let match = true;
    for (let i = 0; i < k; i++) if (prev[prev.length - k + i] !== next[i]) { match = false; break; }
    if (match) return words.slice(k).join(" ");
  }
  return text.trim();
}

/** Pause between aborting a stalled session and opening the next one. */
export const ABORT_RELEASE_MS = 400;

const FATAL = new Set(["not-allowed", "service-not-allowed"]);

/**
 * Keeps Web Speech alive for continuous capture. Browsers (notably Chrome on
 * Android) end or silently stall a session after a few phrases; this restarts
 * from `onend` and recoverable errors, using a short backoff. A watchdog
 * replaces sessions whose transcript stops progressing, including sessions
 * that keep emitting sound events or unchanged results.
 */
export class ContinuousRecognizer {
  readonly live = new LiveTranscript();
  readonly stats: RecognizerStats = { sessions: 0, restarts: 0, errors: 0, watchdogs: 0, results: 0 };
  private readonly o: RecognizerOptions;
  private readonly setTimer: NonNullable<RecognizerOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<RecognizerOptions["clearTimer"]>;
  private readonly now: () => number;
  private readonly deduper = new RecognitionResultDeduper();
  private sr: SR | null = null;
  private want = false;
  private ended = true;
  private interim = "";
  /** Interim promoted at the last end/watchdog; next session may repeat it. */
  private recovered = "";
  private restartTimer: Timer | null = null;
  private stopTimer: Timer | null = null;
  private watchdogTimer: Timer | null = null;
  private lastProgress = 0;
  private sessionHasResult = false;
  private state: RecognitionState = "stopped";
  private errorStreak = 0;

  constructor(options: RecognizerOptions) {
    this.o = options;
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
    this.now = options.now ?? Date.now;
  }

  get active() { return !this.ended; }

  start() {
    if (this.want) return;
    this.want = true;
    this.ended = false;
    this.errorStreak = 0;
    this.setState("starting");
    this.debug("start");
    this.open();
    this.armWatchdog();
  }

  stop() {
    this.want = false;
    this.cancelRestart();
    this.cancelWatchdog();
    this.debug("stop");
    const sr = this.sr;
    if (!sr) { this.promoteInterim(); return this.finish(); }
    try { sr.stop(); } catch { this.detach(); this.promoteInterim(); return this.finish(); }
    if (this.sr !== sr || this.ended) return;
    this.stopTimer = this.setTimer(() => {
      if (this.sr !== sr) return;
      this.detach();
      this.promoteInterim();
      this.finish();
    }, 2000);
  }

  /** Stop without callbacks (unmount). */
  dispose() {
    this.want = false;
    this.ended = true;
    this.state = "stopped";
    this.cancelRestart();
    this.cancelWatchdog();
    if (this.stopTimer) this.clearTimer(this.stopTimer);
    this.detach();
  }

  clear() {
    this.live.clear();
    this.interim = "";
    this.recovered = "";
    this.emit();
  }

  private debug(event: string) {
    this.o.onDebug?.(event, { ...this.stats });
  }

  private setState(state: RecognitionState) {
    if (this.state === state) return;
    this.state = state;
    this.debug(`state ${state}`);
    this.o.onState?.(state);
  }

  /** Drop the current session; its late events are ignored. */
  private detach() {
    const sr = this.sr;
    this.sr = null;
    if (!sr) return;
    sr.onresult = null; sr.onend = null; sr.onerror = null;
    sr.onstart = null; sr.onaudiostart = null;
    sr.onspeechstart = null; sr.onsoundstart = null;
    try { (sr.abort ?? sr.stop).call(sr); } catch { /* already ended */ }
  }

  private open() {
    this.restartTimer = null;
    if (!this.want || this.sr) return;
    let sr: SR;
    try { sr = new this.o.Ctor(); } catch (cause) {
      this.handleStartFailure(cause);
      return;
    }
    this.stats.sessions++;
    this.deduper.restart();
    sr.lang = this.o.lang ?? "id-ID";
    sr.continuous = this.o.sessionContinuous ?? this.o.continuous;
    sr.interimResults = true;
    const current = () => this.sr === sr;
    const ping = (name: string, speech: boolean) => () => {
      if (!current()) return;
      if (this.want && !this.sessionHasResult) this.setState("waiting");
      this.debug(name);
      if (speech) this.o.onActivity();
    };
    sr.onstart = ping("onstart", false);
    sr.onaudiostart = ping("onaudiostart", false);
    sr.onspeechstart = ping("onspeechstart", false);
    sr.onsoundstart = ping("onsoundstart", false);
    sr.onresult = (event) => {
      if (!current()) return;
      this.errorStreak = 0;
      this.stats.results++;
      let heard = false;
      let progressed = false;
      let next = "";
      // Scan every index: Android reports odd resultIndex values; the deduper
      // makes re-reading earlier finals harmless.
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index];
        if (!result || !result[0]) continue;
        const text = result[0].transcript.trim();
        if (!text) continue;
        this.sessionHasResult = true;
        if (this.want) this.setState("listening");
        if (index >= event.resultIndex) heard = true;
        if (!result.isFinal) next += ` ${text}`;
        else if (this.deduper.accept(index, text)) {
          heard = true;
          const fresh = this.recovered ? stripRecoveredOverlap(this.recovered, text) : text;
          if (this.recovered) this.debug(`dedupe vs recovered: "${text}" -> "${fresh}"`);
          this.recovered = "";
          if (fresh) {
            progressed = true;
            this.live.appendFinal(fresh);
            this.o.onFinal(fresh);
          }
        }
      }
      const rawInterim = next.trim().replace(/\s+/g, " ");
      const interim = this.recovered && rawInterim ? stripRecoveredOverlap(this.recovered, rawInterim) : rawInterim;
      if (progressed || interim !== this.interim) this.lastProgress = this.now();
      this.interim = interim;
      this.debug(`onresult #${this.stats.results} n=${event.results.length} i=${event.resultIndex}`);
      if (heard) this.o.onActivity();
      this.emit();
    };
    sr.onerror = (event) => {
      if (!current()) return;
      this.stats.errors++;
      this.debug(`onerror ${event.error}`);
      if (FATAL.has(event.error)) {
        this.want = false;
        this.o.onError("Izin mikrofon ditolak. Pakai ketik manual.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        this.errorStreak++;
        if (this.o.continuous && this.want && event.error === "network") {
          this.o.onError("Layanan pengenalan suara browser gagal terhubung. Sedang mencoba lagi.");
        }
        if (this.o.continuous && this.want && event.error === "audio-capture") {
          this.o.onError("Browser gagal menangkap audio mikrofon. Sedang mencoba lagi.");
        }
      }
      // Some engines fail to emit onend after an error. Retire this session
      // now so neither a permission failure nor a transport error leaves a
      // green microphone attached to a dead recognizer.
      this.detach();
      if (!this.o.continuous && this.want && event.error !== "no-speech" && event.error !== "aborted") {
        this.o.onError("Pengenalan suara terputus. Coba lagi.");
      }
      this.closeCycle();
    };
    sr.onend = () => {
      if (!current()) return;
      this.sr = null;
      this.debug("onend");
      this.closeCycle();
    };
    this.sr = sr;
    this.lastProgress = this.now();
    this.sessionHasResult = false;
    try {
      sr.start();
    } catch (cause) {
      this.handleStartFailure(cause);
    }
  }

  private handleStartFailure(cause: unknown) {
    this.detach();
    this.stats.errors++;
    this.errorStreak++;
    const name = (cause as Error)?.name ?? "Error";
    this.debug(`start threw ${name}`);
    if (name === "NotAllowedError" || name === "SecurityError") {
      this.want = false;
      this.o.onError("Izin mikrofon ditolak. Pakai ketik manual.");
    } else {
      if (this.o.continuous && this.want) return this.scheduleRestart();
      this.want = false;
      this.o.onError("Mikrofon tidak bisa dimulai. Coba lagi.");
    }
    this.cancelWatchdog();
    this.finish();
  }

  private closeCycle() {
    if (this.stopTimer) { this.clearTimer(this.stopTimer); this.stopTimer = null; }
    this.promoteInterim();
    if (this.o.continuous && this.want) return this.scheduleRestart();
    this.want = false;
    this.cancelWatchdog();
    this.finish();
  }

  private scheduleRestart(delay?: number) {
    this.cancelRestart();
    this.setState("recovering");
    const minimumDelay = this.o.restartDelayMs ?? 100;
    const backoff = this.errorStreak ? Math.max(minimumDelay, Math.min(250 * 2 ** (this.errorStreak - 1), 3000)) : minimumDelay;
    this.stats.restarts++;
    this.debug(`restart in ${delay ?? backoff}ms`);
    this.restartTimer = this.setTimer(() => this.open(), delay ?? backoff);
  }

  private armWatchdog() {
    if (!this.o.continuous || !this.want) return;
    const pollMs = Math.min(2000, this.o.watchdogMs ?? 8000);
    this.cancelWatchdog();
    this.watchdogTimer = this.setTimer(() => {
      this.watchdogTimer = null;
      if (!this.want) return;
      // Silence after finished speech is normal (and always precedes a batch
      // flush): only an unfinished phrase that stops changing is a stall.
      // Killing healthy silent sessions made phones stop hearing after a flush.
      const limit = !this.sessionHasResult ? (this.o.startupTimeoutMs ?? 30_000)
        : this.interim ? (this.o.watchdogMs ?? 8000)
        : (this.o.idleTimeoutMs ?? 45_000);
      if (this.sr && this.now() - this.lastProgress >= limit) {
        this.stats.watchdogs++;
        this.debug(this.sessionHasResult ? "watchdog: transcript stalled, restarting" : "watchdog: first text timed out, restarting");
        if (!this.sessionHasResult) {
          this.o.onError("Mikrofon aktif, tetapi browser belum menghasilkan teks. Periksa koneksi atau coba browser lain.");
        }
        this.detach();
        this.promoteInterim();
        // Give the aborted engine time to release the microphone; starting at
        // once can leave the new session silently dead on Chrome Android.
        this.scheduleRestart(Math.max(this.o.restartDelayMs ?? 0, ABORT_RELEASE_MS));
      } else if (!this.sr && !this.restartTimer) {
        this.debug("watchdog: no session, restarting");
        this.scheduleRestart(this.o.restartDelayMs ?? 0);
      }
      this.armWatchdog();
    }, pollMs);
  }

  private cancelWatchdog() {
    if (this.watchdogTimer) this.clearTimer(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  private promoteInterim() {
    const pending = this.interim;
    this.interim = "";
    if (pending) {
      this.recovered = pending;
      this.live.appendFinal(pending);
      this.o.onFinal(pending, true);
    }
    this.emit();
  }

  private emit() {
    this.o.onText(this.live.replaceInterim(this.interim), this.interim);
  }

  private finish() {
    if (this.ended) return;
    this.ended = true;
    this.setState("stopped");
    this.o.onEnd();
  }

  private cancelRestart() {
    if (this.restartTimer) this.clearTimer(this.restartTimer);
    this.restartTimer = null;
  }
}
