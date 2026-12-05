"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { RecognitionResultDeduper } from "./transcript-batcher";

interface SRAlt { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlt }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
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

function getSR(): (new () => SR) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceEngine = "browser" | "api";

interface VoiceOptions {
  continuous?: boolean;
  browserOnly?: boolean;
  onFinal: (text: string) => void;
  onSpeechActivity?: () => void;
  onStopped?: () => void;
}

/** Foreground, user-started capture. No audio is retained when Web Speech is available. */
export function useVoice({ continuous = false, browserOnly = false, onFinal, onSpeechActivity, onStopped }: VoiceOptions) {
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine>("api");
  const srRef = useRef<SR | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const wantRef = useRef(false);
  const sessionRef = useRef(0);
  const recognitionRef = useRef(0);
  const stoppedSessionRef = useRef(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastInterimRef = useRef("");
  const deduperRef = useRef(new RecognitionResultDeduper());
  const finalCb = useRef(onFinal);
  const activityCb = useRef(onSpeechActivity);
  const stoppedCb = useRef(onStopped);
  finalCb.current = onFinal;
  activityCb.current = onSpeechActivity;
  stoppedCb.current = onStopped;

  useEffect(() => setEngine(getSR() ? "browser" : "api"), []);

  const notifyStopped = useCallback((session: number) => {
    if (session !== sessionRef.current || stoppedSessionRef.current === session) return;
    stoppedSessionRef.current = session;
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    stopTimerRef.current = null;
    setListening(false);
    setInterim("");
    lastInterimRef.current = "";
    stoppedCb.current?.();
  }, []);

  const startBrowser = useCallback((Ctor: new () => SR, session: number) => {
    const openCycle = () => {
      if (!wantRef.current || session !== sessionRef.current) return;
      const recognition = ++recognitionRef.current;
      const sr = new Ctor();
      deduperRef.current.restart();
      sr.lang = "id-ID";
      sr.continuous = continuous;
      sr.interimResults = true;
      const isCurrent = () => session === sessionRef.current && recognition === recognitionRef.current && srRef.current === sr;
      const activity = () => {
        if (isCurrent()) activityCb.current?.();
      };
      sr.onspeechstart = activity;
      sr.onsoundstart = activity;
      sr.onresult = (event) => {
        if (!isCurrent()) return;
        let nextInterim = "";
        for (let index = event.resultIndex; index < event.results.length; index++) {
          const result = event.results[index];
          const transcript = result[0].transcript.trim();
          if (result.isFinal) {
            if (transcript && deduperRef.current.accept(index, transcript)) {
              activityCb.current?.();
              finalCb.current(transcript);
            }
          } else {
            nextInterim += result[0].transcript;
          }
        }
        const cleanInterim = nextInterim.trim();
        if (cleanInterim !== lastInterimRef.current) {
          lastInterimRef.current = cleanInterim;
          if (cleanInterim) activityCb.current?.();
        }
        setInterim(cleanInterim);
      };
      sr.onerror = (event) => {
        if (!isCurrent()) return;
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          wantRef.current = false;
          setError("Izin mikrofon ditolak. Pakai ketik manual.");
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          setError("Suara tidak tertangkap, coba lagi.");
        }
      };
      sr.onend = () => {
        if (!isCurrent()) return;
        srRef.current = null;
        setInterim("");
        lastInterimRef.current = "";
        if (continuous && wantRef.current) {
          window.setTimeout(openCycle, 100);
          return;
        }
        wantRef.current = false;
        notifyStopped(session);
      };
      srRef.current = sr;
      try {
        sr.start();
      } catch {
        srRef.current = null;
        wantRef.current = false;
        setError("Mikrofon tidak bisa dimulai. Coba lagi.");
        notifyStopped(session);
      }
    };
    openCycle();
  }, [continuous, notifyStopped]);

  const finishRecording = useCallback(async (blob: Blob, session: number) => {
    setBusy(true);
    try {
      const { text } = await api.transcribe(blob);
      if (session === sessionRef.current && text.trim()) finalCb.current(text.trim());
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
      setError("Mikrofon tidak tersedia. Pakai input ketik untuk mencoba.");
      wantRef.current = false;
      notifyStopped(session);
      return;
    }
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
    recorder.onstop = () => {
      stream?.getTracks().forEach((track) => track.stop());
      recRef.current = null;
      void finishRecording(new Blob(chunks, { type: recorder.mimeType }), session);
    };
    recRef.current = recorder;
    recorder.start();
  }, [finishRecording, notifyStopped]);

  const start = useCallback(async () => {
    if (wantRef.current) return;
    const session = ++sessionRef.current;
    stoppedSessionRef.current = 0;
    setError(null);
    setInterim("");
    wantRef.current = true;
    setListening(true);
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
  }, [browserOnly, notifyStopped, startBrowser, startRecorder]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    wantRef.current = false;
    if (srRef.current) {
      try { srRef.current.stop(); } catch { notifyStopped(session); }
      stopTimerRef.current = setTimeout(() => notifyStopped(session), 750);
      return;
    }
    if (recRef.current && recRef.current.state !== "inactive") {
      recRef.current.stop();
      return;
    }
    notifyStopped(session);
  }, [notifyStopped]);

  useEffect(() => () => {
    wantRef.current = false;
    sessionRef.current++;
    recognitionRef.current++;
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    try { srRef.current?.stop(); } catch {}
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
  }, []);

  return { listening, busy, interim, error, engine, start, stop, toggle: () => (listening ? stop() : start()) };
}
