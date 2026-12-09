"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { buildWhisperPrompt } from "./menu";
import { getActiveCatalog } from "./store";
import { LiveTranscript } from "./transcript-batcher";
import { ContinuousRecognizer, recognitionPlatformOptions, type RecognitionState, type SRCtor } from "./continuous-recognition";
import { recordVoiceDebug, updateVadDebug, voiceDebugEnabled } from "./voice-debug";
import { canRecordUtterances, VadRecorder } from "./vad-recorder";
import { UtteranceQueue } from "./utterance-queue";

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
  onFinal: (text: string, recovered?: boolean, meta?: { lowConfidence?: boolean }) => void;
  onSpeechActivity?: () => void;
  onStopped?: () => void;
}

/** Foreground, user-started capture. Web Speech text is kept in memory; audio is not retained. */
export function useVoice({ continuous = false, browserOnly = false, keepAwake = false, noisyMode = false, onFinal, onSpeechActivity, onStopped }: VoiceOptions) {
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
  const vadRef = useRef<VadRecorder | null>(null);
  const finishVadRef = useRef<(() => Promise<void>) | null>(null);
  const recognizerRef = useRef<ContinuousRecognizer | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const wantRef = useRef(false);
  const sessionRef = useRef(0);
  const stoppedSessionRef = useRef(0);
  const liveRef = useRef(new LiveTranscript());
  const finalCb = useRef(onFinal);
  const activityCb = useRef(onSpeechActivity);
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
        finalCb.current(text, recovered);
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
    const debug = voiceDebugEnabled();
    let utterances = 0;
    let switchedToBrowser = false;
    updateVadDebug({ engine: "vad", utterances: 0, pending: 0, lastUpload: "", lastLatencyMs: null });
    const queue = new UtteranceQueue({
      maxAttempts: 3,
      transcribe: (audio) => {
        const hint = buildWhisperPrompt(getActiveCatalog());
        return api.transcribe(audio, hint ? { hint } : undefined);
      },
      onDebug: recordVoiceDebug,
      onNotice: (message) => { if (session === sessionRef.current) setNotice(message); },
      onProvider: (provider, fallback) => updateVadDebug({ provider: fallback ? `${provider} (fallback: GROQ_API_KEY kosong)` : provider }),
      onPending: (pending) => {
        if (!mountedRef.current) return;
        setProcessing(pending);
        updateVadDebug({ pending });
      },
      onText: (text, result) => {
        setNotice(null);
        updateVadDebug({ lastUpload: `ok (${result.attempts}x)`, lastLatencyMs: result.latencyMs });
        if (!mountedRef.current) return;
        liveRef.current.appendFinal(text);
        setTranscript(liveRef.current.value);
        finalCb.current(text, false, result.lowConfidence ? { lowConfidence: true } : undefined);
      },
      onError: (message) => {
        updateVadDebug({ lastUpload: "failed" });
        if (session !== sessionRef.current) return;
        // If server STT is unavailable/unconfigured, seamlessly switch to browser Web Speech when supported.
        const Ctor = getSR();
        const serverUnavailable = /belum dikonfigurasi|tidak terhubung|503|502/i.test(message);
        if (serverUnavailable && Ctor && wantRef.current && !switchedToBrowser) {
          switchedToBrowser = true;
          recordVoiceDebug("vad server unavailable -> switching to browser SpeechRecognition");
          void recorder.stop().catch(() => undefined);
          queue.close();
          if (vadRef.current === recorder) vadRef.current = null;
          finishVadRef.current = null;
          setEngine("browser");
          setError(null);
          setNotice("Server transkripsi belum aktif, beralih ke pengenalan suara browser…");
          startBrowser(Ctor, session);
          return;
        }
        setError(message);
      },
    });
    let finishing = false;
    const finishVad = async () => {
      if (finishing) return;
      finishing = true;
      wantRef.current = false;
      if (session === sessionRef.current) {
        setStatus("stopped");
        setListening(false);
      }
      await recorder.stop();
      await queue.drain();
      queue.close();
      if (vadRef.current === recorder) vadRef.current = null;
      if (finishVadRef.current === finishVad) finishVadRef.current = null;
      notifyStopped(session);
    };
    const recorder = new VadRecorder({
      noisyMode,
      onDebug: recordVoiceDebug,
      onLevel: debug ? (level) => updateVadDebug({ level }) : undefined,
      onSpeechStart: () => { if (session === sessionRef.current) activityCb.current?.(); },
      onUtterance: (audio) => {
        updateVadDebug({ utterances: ++utterances });
        void queue.push(audio);
        // Single-shot mode (Kasir): auto-stop mic after one complete utterance so background
        // chatter doesn't keep merging into the active cart while processing finishes.
        if (!continuous) void finishVad();
      },
    });
    vadRef.current = recorder;
    try {
      await recorder.start();
    } catch (cause) {
      vadRef.current = null;
      await recorder.stop().catch(() => undefined);
      recordVoiceDebug(`vad start failed: ${(cause as Error).message}`);
      if (session !== sessionRef.current) return;
      setError("Mikrofon tidak tersedia atau izinnya ditolak. Pakai ketik manual.");
      wantRef.current = false;
      notifyStopped(session);
      return;
    }
    if (session !== sessionRef.current || !wantRef.current) {
      await recorder.stop();
      return;
    }
    setStatus("listening");
    finishVadRef.current = finishVad;
  }, [continuous, noisyMode, notifyStopped, startBrowser]);

  const start = useCallback(async () => {
    if (wantRef.current) return;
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
      void vadRef.current?.stop();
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
    listening, status, busy: busy || (!listening && processing > 0), processing, notice, interim, transcript, error, engine, wakeLocked, start, stop, clearTranscript,
    toggle: () => (listening ? stop() : start()),
  };
}
