"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { buildWhisperPrompt } from "./menu";
import { reviewMenuSpeech } from "./voice-menu";
import { eventId, historyEnabled, logVoiceEvent, voiceClipId } from "./voice-events";
import { getActiveCatalog } from "./store";
import { LiveTranscript } from "./transcript-batcher";
import { ContinuousRecognizer, recognitionPlatformOptions, type RecognitionState, type SRCtor } from "./continuous-recognition";
import { recordVoiceDebug, updateVadDebug, voiceDebugEnabled } from "./voice-debug";
import { canRecordUtterances, clipInfo } from "./vad-recorder";
import { VadSession } from "./vad-session";
import type { SileroStatus } from "./silero";
import { ensureFeatureAccess } from "./voucher-gate";

function getSR(): SRCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceEngine = "browser" | "api" | "vad";

/** Server transcription with VAD is primary; Web Speech only when it cannot run. */
export function pickVoiceEngine(): VoiceEngine {
  if (canRecordUtterances()) return "vad";
  return getSR() ? "browser" : "api";
}

interface VoiceOptions {
  continuous?: boolean;
  browserOnly?: boolean;
  /** Keep mobile screen awake while continuous ambient listening is active. */
  keepAwake?: boolean;
  /** Optimize mic capture for loud music / busy street warungs (disables AGC, stricter VAD). */
  noisyMode?: boolean;
  silero?: boolean;
  onFinal: (text: string, recovered?: boolean, meta?: { lowConfidence?: boolean; clipId?: string }) => void;
  onSpeechActivity?: () => void;
  onHold?: (held: boolean) => void;
  onMissingClip?: () => void;
  onStopped?: () => void;
}

/** Foreground, user-started capture. Web Speech text is kept in memory; audio is not retained. */
export function useVoice({ continuous = false, browserOnly = false, keepAwake = false, noisyMode = false, silero = false, onFinal, onSpeechActivity, onHold, onMissingClip, onStopped }: VoiceOptions) {
  const [sileroStatus, setSileroStatus] = useState<SileroStatus>("loading");
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<RecognitionState>("stopped");
  const [busy, setBusy] = useState(false);
  const [interim, setInterim] = useState("");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine>("api");
  const [processing, setProcessing] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [wakeLocked, setWakeLocked] = useState(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const vadRef = useRef<VadSession | null>(null);
  const finishVadRef = useRef<(() => Promise<void>) | null>(null);
  const recognizerRef = useRef<ContinuousRecognizer | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const wantRef = useRef(false);
  const sessionRef = useRef(0);
  const stoppedSessionRef = useRef(0);
  const liveRef = useRef(new LiveTranscript());
  const finalCb = useRef(onFinal);
  const activityCb = useRef(onSpeechActivity);
  const holdCb = useRef(onHold);
  holdCb.current = onHold;
  const missingCb = useRef(onMissingClip);
  missingCb.current = onMissingClip;
  const stoppedCb = useRef(onStopped);
  finalCb.current = onFinal;
  activityCb.current = onSpeechActivity;
  stoppedCb.current = onStopped;

  useEffect(() => setEngine(pickVoiceEngine()), []);

  const clearTranscript = useCallback(() => {
    liveRef.current.clear();
    recognizerRef.current?.clear();
    setInterim("");
    setTranscript("");
  }, []);

  const notifyStopped = useCallback((session: number) => {
    if (session !== sessionRef.current || stoppedSessionRef.current === session) return;
    stoppedSessionRef.current = session;
    setInterim("");
    setListening(false);
    setStatus("stopped");
    stoppedCb.current?.();
  }, []);

  const startBrowser = useCallback((Ctor: SRCtor, session: number) => {
    const recognizer = new ContinuousRecognizer({
      Ctor,
      continuous,
      ...recognitionPlatformOptions(navigator),
      onDebug: recordVoiceDebug,
      onText: (live, nextInterim) => {
        if (session !== sessionRef.current) return;
        setInterim(nextInterim);
        setTranscript(live);
      },
      onFinal: (text, recovered) => {
        if (session !== sessionRef.current) return;
        if (continuous && historyEnabled()) {
          const clipId = eventId();
          logVoiceEvent({ id: clipId, stage: "stt", status: "transcribed", provider: "Web Speech",
            raw: text.slice(0, 4000), transcript: text.slice(0, 4000), reason: recovered ? "Teks sementara dipulihkan" : "" });
          finalCb.current(text, recovered, { clipId });
        } else finalCb.current(text, recovered);
      },
      onActivity: () => { if (session === sessionRef.current) activityCb.current?.(); },
      onState: (state) => {
        if (session !== sessionRef.current) return;
        setStatus(state);
        if (state === "listening") setError(null);
      },
      onError: (message) => { if (session === sessionRef.current) setError(message); },
      onEnd: () => {
        if (session !== sessionRef.current) return;
        if (recognizerRef.current === recognizer) recognizerRef.current = null;
        wantRef.current = false;
        notifyStopped(session);
      },
    });
    recognizerRef.current = recognizer;
    recognizer.start();
  }, [continuous, notifyStopped]);

  const finishRecording = useCallback(async (blob: Blob, session: number) => {
    setBusy(true);
    try {
      const hint = buildWhisperPrompt(getActiveCatalog());
      const { text } = await api.transcribe(blob, hint ? { hint } : undefined);
      if (session === sessionRef.current && text.trim()) {
        liveRef.current.appendFinal(text);
        setTranscript(liveRef.current.value);
        finalCb.current(text.trim());
      }
    } catch (cause) {
      if (session === sessionRef.current) setError((cause as Error).message);
    } finally {
      if (session === sessionRef.current) {
        setBusy(false);
        notifyStopped(session);
      }
    }
  }, [notifyStopped]);

  const startRecorder = useCallback(async (session: number) => {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices?.getUserMedia({ audio: true });
    } catch {
      stream = null;
    }
    if (!stream || typeof MediaRecorder === "undefined" || session !== sessionRef.current) {
      stream?.getTracks().forEach((track) => track.stop());
      setError("Mikrofon tidak tersedia atau izinnya ditolak. Pakai ketik manual.");
      wantRef.current = false;
      notifyStopped(session);
      return;
    }
    const chunks: Blob[] = [];
    const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
    recorder.onstop = () => {
      stream?.getTracks().forEach((track) => track.stop());
      recRef.current = null;
      void finishRecording(new Blob(chunks, { type: recorder.mimeType }), session);
    };
    recRef.current = recorder;
    recorder.start();
    setStatus("listening");
  }, [finishRecording, notifyStopped]);

  const mountedRef = useRef(true);
  const startVad = useCallback(async (session: number) => {
    const current = () => mountedRef.current && sessionRef.current === session;
    let utterances = 0;
    let detector = "energy";
    let discarded = 0;
    let closing: Promise<void> | undefined;
    const finish = (browser?: SRCtor) => {
      if (!browser) wantRef.current = false;
      if (closing) return closing;
      setStatus(browser ? "recovering" : "stopped");
      setListening(Boolean(browser));
      closing = capture.stop().then(() => {
        if (!current()) return;
        if (continuous && discarded && historyEnabled()) logVoiceEvent({
          id: eventId(), stage: "stt", status: "filtered", provider: "VAD",
          reason: `${discarded} bunyi singkat disaring sebelum transkripsi selama sesi`,
        });
        vadRef.current = null;
        finishVadRef.current = null;
        if (browser && wantRef.current) {
          setEngine("browser");
          setError(null);
          setNotice("Beralih ke pengenalan suara browser. Periksa ucapan terakhir.");
          startBrowser(browser, session);
        } else {
          notifyStopped(session);
        }
      });
      return closing;
    };
    updateVadDebug({ engine: "vad", utterances: 0, pending: 0, lastUpload: "", lastLatencyMs: null });
    const capture = new VadSession({
      continuous, noisyMode,
      onNoiseDiscarded: () => { discarded++; },
      onSilero: silero ? (value) => {
        detector = value === "active" ? "silero" : "energy";
        if (current()) setSileroStatus(value);
      } : undefined,
      onLevel: voiceDebugEnabled() ? (level) => updateVadDebug({ level }) : undefined,
      onClip: () => { if (current()) updateVadDebug({ utterances: ++utterances }); },
      onHold: (held) => { if (current()) holdCb.current?.(held); },
      onPending: (pending) => {
        if (!current()) return;
        setProcessing(pending);
        updateVadDebug({ pending });
      },
      onRecovering: (active) => { if (current()) setStatus(active ? "recovering" : "listening"); },
      onFailure: (message) => {
        if (!current()) return;
        recordVoiceDebug(message);
        setError("Mikrofon terputus. Periksa izin mikrofon lalu mulai lagi.");
        void finish();
      },
      onSingle: () => { if (current()) void finish(); },
      queue: {
        maxAttempts: 3,
        deadlineMs: continuous ? 20_000 : 120_000,
        onMissingClip: () => { if (current()) missingCb.current?.(); },
        transcribe: async (audio, signal) => {
          const hint = buildWhisperPrompt(getActiveCatalog());
          if (!continuous || !historyEnabled()) return api.transcribe(audio, { hint, signal });
          const clipId = voiceClipId(audio);
          const vad = detector;
          const result = await api.transcribe(audio, { hint, signal, observe: clip => {
            logVoiceEvent({
              id: clipId, stage: "stt", status: clip.text ? "transcribed" : "filtered",
              raw: clip.raw.slice(0, 4000), transcript: clip.text.slice(0, 4000), provider: clip.provider,
              vad, latencyMs: clip.latencyMs, ...clipInfo.get(audio),
              reason: clip.droppedSegments ? `${clip.droppedSegments} segmen disaring` :
                !clip.text ? (clip.raw ? "Teks disaring" : "Tidak ada teks") : clip.lowConfidence ? "Suara kurang jelas" : "",
            });
          } });
          return { ...result, clipId };
        },
        onDebug: recordVoiceDebug,
        onNotice: (message) => { if (current()) setNotice(message); },
        onProvider: (provider, fallback) => {
          if (current()) updateVadDebug({ provider: fallback ? `${provider} (fallback)` : provider });
        },
        onText: (raw, result) => {
          if (!current()) return;
          const { text, notice } = continuous ? reviewMenuSpeech(raw, getActiveCatalog()) : { text: raw, notice: null };
          setNotice(notice);
          updateVadDebug({ lastUpload: `ok (${result.attempts}x)`, lastLatencyMs: result.latencyMs });
          liveRef.current.appendFinal(text);
          setTranscript(liveRef.current.value);
          finalCb.current(text, false, { clipId: result.clipId, lowConfidence: !!(result.lowConfidence || notice) });
        },
        onError: (message, code) => {
          if (!current()) return;
          updateVadDebug({ lastUpload: "failed" });
          if (continuous && historyEnabled()) logVoiceEvent({
            id: eventId(), stage: "stt", status: "failed", vad: detector,
            reason: code ? `Transkripsi gagal (HTTP ${code})` : "Transkripsi gagal",
          });
          const browser = getSR();
          const unavailable = (code && code >= 500) || /belum dikonfigurasi|tidak terhubung|failed to fetch|networkerror/i.test(message);
          if (unavailable && browser && wantRef.current && !closing) {
            setNotice("Transkripsi terganggu. Menyelesaikan rekaman sebelum beralih ke browser…");
            void finish(browser);
          } else {
            setError(message);
          }
        },
      },
    });
    vadRef.current = capture;
    finishVadRef.current = finish;
    try {
      await capture.start();
      if (current() && !closing) setStatus("listening");
    } catch (cause) {
      if (!current() || closing) return;
      recordVoiceDebug(`vad start failed: ${(cause as Error).message}`);
      setError("Mikrofon tidak tersedia atau izinnya ditolak. Pakai ketik manual.");
      await finish();
    }
  }, [continuous, noisyMode, silero, notifyStopped, startBrowser]);

  const start = useCallback(async () => {
    if (wantRef.current) return;
    // Voucher sheet appears first; microphone permission is only requested after access is granted.
    const allowed = await ensureFeatureAccess();
    if (!allowed) return;
    // Finish and flush the previous customer's batch before opening another mic.
    if (finishVadRef.current) {
      const previous = sessionRef.current;
      setNotice("Menunggu ucapan terakhir sebelum memulai sesi baru…");
      await finishVadRef.current();
      if (!mountedRef.current || previous !== sessionRef.current || wantRef.current) return;
    }
    setNotice(null);
    setSileroStatus("loading");
    const session = ++sessionRef.current;
    stoppedSessionRef.current = 0;
    clearTranscript();
    setError(null);
    wantRef.current = true;
    setListening(true);
    setStatus("starting");
    if (pickVoiceEngine() === "vad") {
      setEngine("vad");
      await startVad(session);
      return;
    }
    const Ctor = getSR();
    if (Ctor) {
      startBrowser(Ctor, session);
      return;
    }
    if (browserOnly) {
      setError("Web Speech tidak tersedia di browser ini. Pakai input ketik; audio tidak akan diunggah.");
      wantRef.current = false;
      notifyStopped(session);
      return;
    }
    await startRecorder(session);
  }, [browserOnly, clearTranscript, notifyStopped, startBrowser, startRecorder, startVad]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    wantRef.current = false;
    if (finishVadRef.current) {
      setStatus("stopped");
      setListening(false);
      void finishVadRef.current();
      return;
    }
    if (recognizerRef.current) {
      recognizerRef.current.stop();
      return;
    }
    if (recRef.current && recRef.current.state !== "inactive") {
      recRef.current.stop();
      return;
    }
    notifyStopped(session);
  }, [notifyStopped]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wantRef.current = false;
      sessionRef.current++;
      recognizerRef.current?.dispose();
      recognizerRef.current = null;
      vadRef.current?.dispose();
      finishVadRef.current = null;
      vadRef.current = null;
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    };
  }, []);

  useEffect(() => {
    if (!keepAwake || !listening) {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
      setWakeLocked(false);
      return;
    }
    let active = true;
    const acquire = async () => {
      if (!("wakeLock" in navigator) || !navigator.wakeLock || !active) return;
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (!active) { void sentinel.release().catch(() => undefined); return; }
        wakeLockRef.current = sentinel;
        setWakeLocked(true);
        recordVoiceDebug("screen wakeLock active");
      } catch {
        setWakeLocked(false);
      }
    };
    void acquire();
    const onVisible = () => {
      if (document.visibilityState === "visible" && (!wakeLockRef.current || wakeLockRef.current.released)) {
        void acquire();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
      setWakeLocked(false);
    };
  }, [keepAwake, listening]);

  return {
    listening, status, busy: busy || (!listening && processing > 0), processing, notice, interim, transcript, error, engine, sileroStatus, wakeLocked, start, stop, clearTranscript,
    commitInterim: () => recognizerRef.current?.commitInterim(),
    toggle: () => (listening ? stop() : start()),
  };
}
