"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, API_MODE } from "./api";

/* Minimal typings for the Web Speech API (not in lib.dom for all TS versions). */
interface SRAlt { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlt }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: SREvent) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
}

function getSR(): (new () => SR) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceEngine = "browser" | "api";

/**
 * Voice capture. Uses the browser Web Speech API (id-ID) when available,
 * otherwise records audio and sends it to api.transcribe() (mock returns sample speech).
 * `continuous` keeps listening and emits each final phrase (Catat Seharian screen).
 */
export function useVoice({ continuous = false, onFinal }: { continuous?: boolean; onFinal: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine>("api");
  const srRef = useRef<SR | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const wantRef = useRef(false);
  const cb = useRef(onFinal);
  cb.current = onFinal;

  useEffect(() => setEngine(getSR() ? "browser" : "api"), []);

  const startBrowser = useCallback((Ctor: new () => SR) => {
    const sr = new Ctor();
    sr.lang = "id-ID";
    sr.continuous = continuous;
    sr.interimResults = true;
    sr.onresult = (e) => {
      let tmp = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) cb.current(r[0].transcript.trim());
        else tmp += r[0].transcript;
      }
      setInterim(tmp);
    };
    sr.onerror = (e) => {
      if (e.error === "not-allowed") {
        wantRef.current = false;
        setError("Izin mikrofon ditolak. Pakai ketik manual.");
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        setError("Suara tidak tertangkap, coba lagi.");
      }
    };
    sr.onend = () => {
      setInterim("");
      // Chrome stops after silence; restart while the owner keeps the mic on
      if (continuous && wantRef.current) {
        try { sr.start(); return; } catch {}
      }
      wantRef.current = false;
      setListening(false);
    };
    srRef.current = sr;
    sr.start();
  }, [continuous]);

  const startRecorder = useCallback(async () => {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices?.getUserMedia({ audio: true });
    } catch {
      stream = null;
    }
    if (!stream || typeof MediaRecorder === "undefined") {
      stream?.getTracks().forEach((track) => track.stop());
      recRef.current = null;
      if (API_MODE === "live") {
        wantRef.current = false;
        setListening(false);
        setError("Mikrofon tidak tersedia atau izinnya ditolak. Pakai ketik manual.");
      }
      return;
    }
    const chunks: Blob[] = [];
    const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
    const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stream!.getTracks().forEach((t) => t.stop());
      void finish(new Blob(chunks, { type: rec.mimeType }));
    };
    recRef.current = rec;
    rec.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = async (blob: Blob) => {
    setBusy(true);
    try {
      const { text } = await api.transcribe(blob);
      if (text) cb.current(text);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const start = useCallback(async () => {
    setError(null);
    wantRef.current = true;
    setListening(true);
    const Ctor = getSR();
    if (Ctor) {
      try { startBrowser(Ctor); return; } catch {
        srRef.current = null;
      }
    }
    await startRecorder();
  }, [startBrowser, startRecorder]);

  const stop = useCallback(() => {
    wantRef.current = false;
    setListening(false);
    setInterim("");
    if (srRef.current) {
      srRef.current.stop();
      srRef.current = null;
      return;
    }
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    else void finish(new Blob());
    recRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { wantRef.current = false; srRef.current?.stop(); }, []);

  return { listening, busy, interim, error, engine, start, stop, toggle: () => (listening ? stop() : start()) };
}
