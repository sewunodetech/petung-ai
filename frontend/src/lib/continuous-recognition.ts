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

type Timer = ReturnType<typeof setTimeout>;

export interface RecognizerOptions {
  Ctor: SRCtor;
  continuous: boolean;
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
  restartDelayMs?: number;
  /** Restart when a live session shows no sign of life for this long. */
  watchdogMs?: number;
  /** Debug trace: recognition events, errors and restarts. */
  onDebug?: (event: string, stats: RecognizerStats) => void;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}

/**
 * Keeps Web Speech alive for continuous capture. Browsers end a recognition
 * session after a phrase or a no-speech timeout; this restarts it immediately
 * and keeps one growing transcript across restarts.
 */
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

const FATAL = new Set(["not-allowed", "service-not-allowed"]);

/**
 * Keeps Web Speech alive for continuous capture. Browsers (notably Chrome on
 * Android) end or silently stall a session after a few phrases; this restarts
 * from `onend`, retries every non-permission error with short backoff and no
 * cap, and a watchdog replaces a session that stops reporting anything.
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
  private lastAlive = 0;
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
    this.cancelRestart();
    this.cancelWatchdog();
    if (this.stopTimer) this.clearTimer(this.stopTimer);
    this.detach();
  }

  clear() {
    this.live.clear();
    this.interim = "";
    this.emit();
  }

  private debug(event: string) {
    this.o.onDebug?.(event, { ...this.stats });
  }

  private alive() { this.lastAlive = this.now(); }

  /** Drop the current session; its late events are ignored. */
  private detach() {
    const sr = this.sr;
    this.sr = null;
    if (!sr) return;
    sr.onresult = null; sr.onend = null; sr.onerror = null;
    try { (sr.abort ?? sr.stop).call(sr); } catch { /* already ended */ }
  }

  private open() {
    this.restartTimer = null;
    if (!this.want || this.sr) return;
    const sr = new this.o.Ctor();
    this.stats.sessions++;
    this.deduper.restart();
    sr.lang = this.o.lang ?? "id-ID";
    sr.continuous = this.o.continuous;
    sr.interimResults = true;
    const current = () => this.sr === sr;
    const ping = (name: string, speech: boolean) => () => {
      if (!current()) return;
      this.alive();
      this.debug(name);
      if (speech) this.o.onActivity();
    };
    sr.onstart = ping("onstart", false);
    sr.onaudiostart = ping("onaudiostart", false);
    sr.onspeechstart = ping("onspeechstart", false);
    sr.onsoundstart = ping("onsoundstart", false);
    sr.onresult = (event) => {
      if (!current()) return;
      this.alive();
      this.errorStreak = 0;
      this.stats.results++;
      let heard = false;
      let next = "";
      // Scan every index: Android reports odd resultIndex values; the deduper
      // makes re-reading earlier finals harmless.
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index];
        if (!result || !result[0]) continue;
        const text = result[0].transcript.trim();
        if (!text) continue;
        if (index >= event.resultIndex) heard = true;
        if (!result.isFinal) next += ` ${text}`;
        else if (this.deduper.accept(index, text)) {
          heard = true;
          const fresh = this.recovered ? stripRecoveredOverlap(this.recovered, text) : text;
          if (this.recovered) this.debug(`dedupe vs recovered: "${text}" -> "${fresh}"`);
          this.recovered = "";
          if (fresh) {
            this.live.appendFinal(fresh);
            this.o.onFinal(fresh);
          }
        }
      }
      const interim = next.trim().replace(/\s+/g, " ");
      this.interim = this.recovered && interim ? stripRecoveredOverlap(this.recovered, interim) : interim;
      this.debug(`onresult #${this.stats.results} n=${event.results.length} i=${event.resultIndex}`);
      if (heard) this.o.onActivity();
      this.emit();
    };
    sr.onerror = (event) => {
      if (!current()) return;
      this.alive();
      this.stats.errors++;
      this.debug(`onerror ${event.error}`);
      if (FATAL.has(event.error)) {
        this.want = false;
        this.o.onError("Izin mikrofon ditolak. Pakai ketik manual.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        this.errorStreak++;
      }
      // onend follows; it restarts. The watchdog covers a missing onend.
    };
    sr.onend = () => {
      if (!current()) return;
      this.sr = null;
      this.debug("onend");
      if (this.stopTimer) { this.clearTimer(this.stopTimer); this.stopTimer = null; }
      // Chrome can end a session with an un-finalized hypothesis; keep it.
      this.promoteInterim();
      if (this.o.continuous && this.want) return this.scheduleRestart();
      this.want = false;
      this.cancelWatchdog();
      this.finish();
    };
    this.sr = sr;
    this.alive();
    try {
      sr.start();
    } catch (cause) {
      this.sr = null;
      this.stats.errors++;
      this.errorStreak++;
      this.debug(`start threw ${(cause as Error)?.name ?? "error"}`);
      if (this.o.continuous && this.want) return this.scheduleRestart();
      this.want = false;
      this.o.onError("Mikrofon tidak bisa dimulai. Coba lagi.");
      this.finish();
    }
  }

  private scheduleRestart(delay?: number) {
    this.cancelRestart();
    const backoff = this.errorStreak ? Math.min(250 * 2 ** (this.errorStreak - 1), 3000) : (this.o.restartDelayMs ?? 100);
    this.stats.restarts++;
    this.debug(`restart in ${delay ?? backoff}ms`);
    this.restartTimer = this.setTimer(() => this.open(), delay ?? backoff);
  }

  private armWatchdog() {
    if (!this.o.continuous) return;
    const limit = this.o.watchdogMs ?? 8000;
    this.cancelWatchdog();
    this.watchdogTimer = this.setTimer(() => {
      this.watchdogTimer = null;
      if (!this.want) return;
      if (this.sr && this.now() - this.lastAlive >= limit) {
        this.stats.watchdogs++;
        this.debug("watchdog: session silent, restarting");
        this.detach();
        this.promoteInterim();
        this.scheduleRestart(0);
      } else if (!this.sr && !this.restartTimer) {
        this.debug("watchdog: no session, restarting");
        this.scheduleRestart(0);
      }
      this.armWatchdog();
    }, Math.min(2000, limit));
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
    this.o.onEnd();
  }

  private cancelRestart() {
    if (this.restartTimer) this.clearTimer(this.restartTimer);
    this.restartTimer = null;
  }
}
