"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type OwnerBatchResult, type OwnerBatchTransaction, type RecentContextTx, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { prepareSilero, releaseSilero, SILERO_BYTES } from "@/lib/silero-download";
import { VoiceDebugOverlay } from "@/components/VoiceDebugOverlay";
import { appendDevLog } from "@/lib/dev-log";
import { logVoiceDebug } from "@/lib/voice-debug";
import { OrderLines, mergeItems } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { LoadMore, usePaged } from "@/components/LoadMore";
import { VoiceReviewCard } from "@/components/VoiceReviewCard";
import { VoiceHistory } from "@/components/VoiceHistory";
import { logVoiceEvent, type VoiceEvent } from "@/lib/voice-events";
import { businessDateForInstant, businessDayWindow, needsVoiceReview } from "@/lib/closing";
import { getActiveCatalog, getStoreProfile, hydrateCatalogFromServer, subscribeStore } from "@/lib/store";
import { parseOrderText } from "@/lib/parse";
import { isPureChatter } from "@/lib/unmatched";
import { QUIET_SECONDS, TranscriptBatcher, type TranscriptBatch } from "@/lib/transcript-batcher";
import { HISTORY_REVIEW, INCOMPLETE_SPEECH, loadVoiceBatches, saveVoiceBatches, voiceReview, type VoiceBatchRecord } from "@/lib/voice-batches";

const SAMPLES = [
  "nasi dua rendang satu ayam pop satu es teh dua",
  "nasi satu dendeng balado satu daun singkong satu",
  "makan karyawan nasi tiga gulai ikan dua telur balado satu",
];

function detectPaymentMethodLocal(text: string): "tunai" | "qris" | undefined {
  if (/\b(qris|kris|scan|barcode|transfer)\b/i.test(text)) return "qris";
  if (/\b(tunai|cash|kembalian|uang\s+pas|susuk|susuke|jujul|jujule)\b/i.test(text)) return "tunai";
  return undefined;
}

function summarizeLocally(batchId: string, transcript: string, catalog: ReturnType<typeof getActiveCatalog>): OwnerBatchResult {
  const parsed = parseOrderText(transcript, catalog);
  const paymentMethod = detectPaymentMethodLocal(transcript);
  const summary = parsed.items.length
    ? parsed.items.map((item) => `${item.name} ×${item.qty}`).join(", ")
    : transcript.slice(0, 120);
  return { batchId, summary, ...(paymentMethod ? { paymentMethod } : {}), ...parsed };
}

const NOISY_MODE_KEY = "petung.voice.noisy.v1";
const SILERO_KEY = "petung.voice.silero.v1";
const CHIME_KEY = "petung.voice.chime.v1";

const QTY_WORDS = new Set([
  "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh",
  "sebelas", "setengah", "bungkus", "porsi", "gelas", "piring",
]);

function playSoftChime(kind: "success" | "review" = "success") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    if (kind === "success") {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.08);
    } else {
      osc.frequency.setValueAtTime(540, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.11);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 400);
  } catch {}
}

export default function Owner() {
  const [forceStaff, setForceStaff] = useState(false);
  const [noisyMode, setNoisyMode] = useState(false);
  const [silero, setSilero] = useState(true);
  const [chimeOn, setChimeOn] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [download, setDownload] = useState<number | "ready" | "failed">(0);
  const [retryDownload, setRetryDownload] = useState(0);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const [sessionNewCount, setSessionNewCount] = useState(0);

  useEffect(() => {
    if (!silero) return;
    try { if (localStorage.getItem(SILERO_KEY) === "0") return; } catch {}
    let active = true;
    void prepareSilero(bytes => {
      if (active) setDownload(bytes);
    }).then(
      () => { if (active) setDownload("ready"); },
      () => { if (active) setDownload("failed"); },
    );
    return () => {
      active = false;
    };
  }, [silero, retryDownload]);

  const [list, setList] = useState<Transaction[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ items: LineItem[]; type: Transaction["type"] } | null>(null);
  const [typed, setTyped] = useState("");
  const [catalog, setCatalog] = useState(getActiveCatalog);
  const [batches, setBatches] = useState<VoiceBatchRecord[]>([]);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [flushDeadline, setFlushDeadline] = useState<number | null>(null);
  const [countdownNow, setCountdownNow] = useState(() => Date.now());
  const batchesRef = useRef<VoiceBatchRecord[]>([]);
  const listRef = useRef<Transaction[]>([]);
  const forceStaffRef = useRef(forceStaff);
  const chimeRef = useRef(chimeOn);
  const batcherRef = useRef<TranscriptBatcher | null>(null);
  const clearVoiceRef = useRef<() => void>(() => undefined);
  const processingRef = useRef(new Set<string>());
  const { show: showToast, node: toastNode } = useToast();
  forceStaffRef.current = forceStaff;
  listRef.current = list;
  chimeRef.current = chimeOn;

  const markFresh = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setFreshIds((prev) => Array.from(new Set([...ids, ...prev])));
    setSessionNewCount((c) => c + ids.length);
    window.setTimeout(() => {
      setFreshIds((prev) => prev.filter((id) => !ids.includes(id)));
    }, 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const profile = getStoreProfile();
      const date = businessDateForInstant(new Date(), profile);
      const interval = businessDayWindow(date, profile);
      const all = await api.listTransactions({ from: interval.start.toISOString(), to: interval.end.toISOString() });
      setList(all.filter((t) => (t.type === "sale" || t.type === "staff_meal") && t.reviewStatus !== "discarded" && !(profile.onboardingComplete && t.isDemo)));
    } catch (cause) {
      showToast((cause as Error).message || "Gagal memuat catatan hari ini");
    }
  }, [showToast]);

  useEffect(() => {
    void hydrateCatalogFromServer(() => api.getMenu({ includeArchived: true }));
    void refresh();
  }, [refresh]);
  useEffect(() => subscribeStore(() => { setCatalog(getActiveCatalog()); void refresh(); }), [refresh]);

  const commitBatches = useCallback((update: (current: VoiceBatchRecord[]) => VoiceBatchRecord[]) => {
    const next = update(batchesRef.current).slice(0, 100);
    batchesRef.current = next;
    saveVoiceBatches(next);
    setBatches(next);
  }, []);

  useEffect(() => {
    const stored = loadVoiceBatches();
    batchesRef.current = stored;
    saveVoiceBatches(stored);
    setBatches(stored);
    try { setNoisyMode(localStorage.getItem(NOISY_MODE_KEY) === "1"); } catch {}
    try { setSilero(localStorage.getItem(SILERO_KEY) !== "0"); } catch {}
    try { setChimeOn(localStorage.getItem(CHIME_KEY) !== "0"); } catch {}
  }, []);

  const processBatch = useCallback(async (batchId: string) => {
    if (processingRef.current.has(batchId)) return;
    const batch = batchesRef.current.find((item) => item.id === batchId);
    if (!batch || batch.status === "ready") return;
    processingRef.current.add(batchId);
    const began = Date.now();
    let provider = "";
    let summary = "";
    let interpretation = "";
    const record = (status: VoiceEvent["status"], reason: string) => {
      if (batch.typed) return;
      logVoiceEvent({ id: batchId, stage: "batch", status, reason, provider, summary, interpretation,
        transcript: batch.transcript.slice(0, 4000), clips: batch.clips, latencyMs: Date.now() - began });
    };
    // 0ms pre-filter: skip pure ambient chatter ("permisi", "makasih", "hahaha") without calling LLM.
    if (!batch.incomplete && isPureChatter(batch.transcript)) {
      record("ignored", "Obrolan atau sapaan");
      logVoiceDebug(`skip pure chatter (${batch.transcript.length} chars)`);
      appendDevLog({
        stage: "ai",
        screen: "catat",
        status: "ignored",
        engine: "chatter-skip",
        latencyMs: 0,
        transcript: batch.transcript,
        outcome: "Dilewati 0ms (obrolan/sapaan murni)",
      });
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, status: "ignored", summary: "Bukan transaksi", error: undefined,
      } : item));
      processingRef.current.delete(batchId);
      return;
    }
    commitBatches((current) => current.map((item) => item.id === batchId ? { ...item, status: "summarizing", error: undefined } : item));
    try {
      const activeCatalog = getActiveCatalog();
      if (!activeCatalog.length) throw new Error("Katalog aktif kosong. Tambahkan menu di Pengaturan.");
      // Share last 2 minutes of recorded transactions so AI recognizes payment/handover repeats instead of double-counting.
      const nowMs = Date.now();
      const recentTransactions: RecentContextTx[] = listRef.current
        .filter((tx) => tx.reviewStatus !== "discarded")
        .map((tx) => ({ tx, ageSec: Math.max(0, Math.round((nowMs - Date.parse(tx.createdAt || tx.at)) / 1000)) }))
        .filter(({ ageSec }) => ageSec <= 120)
        .slice(0, 3)
        .map(({ tx, ageSec }) => ({
          id: tx.id,
          secondsAgo: ageSec,
          summary: tx.batchSummary || tx.items.map((i) => `${i.name} ×${i.qty}`).join(", "),
          ...(tx.paymentMethod ? { paymentMethod: tx.paymentMethod } : {}),
        }));
      logVoiceDebug(`POST summarize ${batch.transcript.length} chars (recent=${recentTransactions.length})`);
      const started = Date.now();
      let result: OwnerBatchResult;
      let usedLocalFallback = false;
      let aiErrorMsg = "";
      try {
        result = await api.summarizeOwnerBatch({
          batchId,
          text: batch.transcript,
          catalog: activeCatalog,
          ...(recentTransactions.length && !batch.fromHistory ? { recentTransactions } : {}),
        });
        logVoiceDebug(`summarize ok ${Date.now() - started}ms, ${result.items.length} items, ${result.unmatched.length} unmatched${result.duplicateOfId ? `, dup=${result.duplicateOfId}` : ""}`);
      } catch (aiError) {
        aiErrorMsg = (aiError as Error).message || "AI gagal";
        logVoiceDebug(`AI unavailable (${aiErrorMsg}), using local parser fallback`);
        result = summarizeLocally(batchId, batch.transcript, activeCatalog);
        usedLocalFallback = true;
      }
      const latencyMs = Date.now() - started;
      provider = usedLocalFallback ? "parser lokal" : "LLM";
      summary = result.summary.slice(0, 1000);
      interpretation = (result.transactions?.length ? result.transactions : [result]).map(tx =>
        [tx.kind, ...tx.items.map(item => `${item.name} ×${item.qty}`), tx.paymentMethod,
          ...tx.unmatched.map(word => `? ${word}`)].filter(Boolean).join(" · ")
      ).join(" / ").slice(0, 1500);
      const aiSnapshot = {
        summary: result.summary,
        kind: result.kind,
        paymentMethod: result.paymentMethod,
        duplicateOfId: result.duplicateOfId,
        items: result.items,
        unmatched: result.unmatched,
        total: result.total,
        transactionCount: result.transactions?.length,
      };
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, summary: result.summary, items: result.items, unmatched: result.unmatched,
      } : item));

      // Cross-batch handover/payment confirmation of a recent order: never double-count; update paymentMethod if newly spoken.
      if (result.duplicateOfId) {
        if (batch.incomplete || batch.fromHistory || batch.lowConfidence) throw new Error(INCOMPLETE_SPEECH);
        const target = listRef.current.find((tx) => tx.id === result.duplicateOfId);
        if (target && result.paymentMethod && target.paymentMethod !== result.paymentMethod) {
          const updated = await api.updateTransaction(target.id, { paymentMethod: result.paymentMethod });
          setList((current) => current.map((item) => item.id === updated.id ? updated : item));
          showToast(`Pembayaran dicatat: ${result.paymentMethod === "qris" ? "QRIS" : "Tunai"}`);
        }
        record("duplicate", "Konfirmasi transaksi sebelumnya");
        appendDevLog({
          stage: "ai",
          screen: "catat",
          status: "ignored",
          engine: "llm",
          latencyMs,
          transcript: batch.transcript,
          aiResult: aiSnapshot,
          outcome: `Konfirmasi ulang transaksi ${result.duplicateOfId}${result.paymentMethod ? ` (update ${result.paymentMethod})` : ""}`,
        });
        commitBatches((current) => current.map((item) => item.id === batchId ? {
          ...item, status: "ignored", transactionId: result.duplicateOfId, error: undefined,
        } : item));
        return;
      }

      const drafts: OwnerBatchTransaction[] = result.transactions && result.transactions.length > 0
        ? result.transactions
        : [{
          summary: result.summary,
          kind: result.kind,
          paymentMethod: result.paymentMethod,
          items: result.items,
          total: result.total,
          unmatched: result.unmatched,
        }];

      const savable = drafts.filter((draft) => draft.items.length > 0);
      if (!savable.length) {
        if (batch.incomplete) throw new Error(INCOMPLETE_SPEECH);
        if (!result.unmatched.length) {
          record("ignored", "Tidak dikenali sebagai pesanan");
          appendDevLog({
            stage: "ai",
            screen: "catat",
            status: usedLocalFallback ? "fallback" : "ignored",
            engine: usedLocalFallback ? "local-fallback" : "llm",
            latencyMs,
            transcript: batch.transcript,
            aiResult: aiSnapshot,
            error: aiErrorMsg || undefined,
            outcome: "Diabaikan (AI menilai bukan transaksi / tidak ada menu cocok)",
          });
          // Ambient non-transaction chatter (greetings, small talk) — ignore quietly without error noise.
          commitBatches((current) => current.map((item) => item.id === batchId ? {
            ...item, status: "ignored", summary: result.summary || "Bukan transaksi", error: undefined,
          } : item));
          return;
        }
        appendDevLog({
          stage: "ai",
          screen: "catat",
          status: "error",
          engine: usedLocalFallback ? "local-fallback" : "llm",
          latencyMs,
          transcript: batch.transcript,
          aiResult: aiSnapshot,
          error: aiErrorMsg || `Tidak ada menu cocok (unmatched: ${result.unmatched.join(", ")})`,
          outcome: "Masuk Antrean ucapan (Perlu dipilih manual)",
        });
        throw new Error(usedLocalFallback
          ? `Belum ada di menu: ${result.unmatched.join(", ")}. Pilih manual atau tambahkan.`
          : `Belum ada di menu: ${result.unmatched.join(", ")}. Pilih menu manual atau coba lagi.`);
      }

      const { transactions: created, replayed } = await api.saveVoiceBatch({
        batchId, at: batch.createdAt, transcript: batch.transcript, catalog: activeCatalog,
        entries: savable.map(entry => {
          const type = batch.forcedType || entry.kind;
          return {
            type, items: entry.items,
            note: type === "staff_meal" ? "Konsumsi karyawan" : undefined,
            paymentMethod: entry.paymentMethod,
            ...voiceReview(batch, entry.unmatched),
            batchSummary: entry.summary,
          };
        }),
      });

      setList((current) => {
        const existing = new Set(current.map((item) => item.id));
        const fresh = created.filter((item) => !existing.has(item.id));
        return fresh.length ? [...fresh.reverse(), ...current] : current;
      });
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, status: "ready", transactionId: created[0]?.id, error: undefined,
      } : item));

      const pendingCount = created.filter((tx) => tx.reviewStatus === "pending").length;
      const confirmedFresh = created.filter((tx) => tx.reviewStatus !== "pending").map((tx) => tx.id);
      if (!replayed) {
        if (confirmedFresh.length > 0) {
          markFresh(confirmedFresh);
          if (chimeRef.current) playSoftChime("success");
        } else if (pendingCount > 0 && chimeRef.current) {
          playSoftChime("review");
        }
      }

      record(pendingCount ? "pending" : "confirmed", replayed ? "Sudah tersimpan" : batch.fromHistory ? "Koreksi riwayat suara" : "Pesanan tersimpan");
      const totalSaved = created.reduce((sum, tx) => sum + tx.total, 0);
      appendDevLog({
        stage: "ai",
        screen: "catat",
        status: usedLocalFallback ? "fallback" : "ok",
        engine: usedLocalFallback ? "local-fallback" : "llm",
        latencyMs,
        transcript: batch.transcript,
        aiResult: aiSnapshot,
        error: aiErrorMsg || undefined,
        outcome: pendingCount > 0
          ? `Tersimpan ${created.length} transaksi (${pendingCount} perlu dicek)`
          : `Otomatis tercatat (${created.length} transaksi, ${rupiah(totalSaved)})`,
      });
      if (replayed) {
        showToast("Batch sudah tersimpan. Cek catatan sebelumnya.");
      } else if (pendingCount === 0) {
        showToast(created.length > 1
          ? `${created.length} transaksi tercatat (${rupiah(totalSaved)})`
          : usedLocalFallback
            ? `Tercatat ${rupiah(totalSaved)} (mode cepat lokal)`
            : `Tercatat ${rupiah(totalSaved)} · ketuk untuk ubah`);
      } else {
        showToast(batch.incomplete ? INCOMPLETE_SPEECH : "Pesanan perlu dicek · masuk antrean cek");
      }
    } catch (cause) {
      const message = (cause as Error).message || "Gagal memproses batch";
      record("failed", batch.incomplete ? "Ucapan terputus" : "Belum berhasil dicatat");
      logVoiceDebug(`batch failed: ${message}`);
      showToast(message);
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, status: "failed", error: message,
      } : item));
    } finally {
      processingRef.current.delete(batchId);
    }
  }, [commitBatches, markFresh, showToast]);

  const enqueueBatch = useCallback((batch: TranscriptBatch) => {
    clearVoiceRef.current();
    const record: VoiceBatchRecord = {
      ...batch, status: "queued", forcedType: forceStaffRef.current ? "staff_meal" : undefined,
    };
    commitBatches((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    void processBatch(record.id);
  }, [commitBatches, processBatch]);

  useEffect(() => {
    const batcher = new TranscriptBatcher({
      onBatch: enqueueBatch,
      onDeadline: setFlushDeadline,
      onDebug: logVoiceDebug,
      adaptive: true,
      maxBatchMs: 45_000,
      maxChars: 1500,
    });
    batcherRef.current = batcher;
    return () => {
      batcher.dispose();
      batcherRef.current = null;
    };
  }, [enqueueBatch]);

  useEffect(() => {
    if (flushDeadline === null) return;
    setCountdownNow(Date.now());
    const id = window.setInterval(() => setCountdownNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [flushDeadline]);

  const voice = useVoice({
    continuous: true,
    keepAwake: true,
    noisyMode,
    silero,
    onFinal: (text, recovered, meta) => recovered
      ? batcherRef.current?.addRecovered(text, meta?.clipId)
      : batcherRef.current?.addFinal(text, meta?.lowConfidence, meta?.clipId),
    onSpeechActivity: () => batcherRef.current?.activity(),
    onHold: (held) => batcherRef.current?.setHeld(held),
    onMissingClip: () => batcherRef.current?.markMissingClip(),
    onStopped: () => batcherRef.current?.stop(),
  });
  clearVoiceRef.current = voice.clearTranscript;
  const toggle = () => { if (voice.listening) voice.stop(); else void voice.start(); };

  const toggleNoisyMode = () => {
    const next = !noisyMode;
    setNoisyMode(next);
    try {
      if (next) localStorage.setItem(NOISY_MODE_KEY, "1");
      else localStorage.removeItem(NOISY_MODE_KEY);
    } catch {}
    if (voice.listening) {
      voice.stop();
      showToast(next ? "Mode Bising aktif · tekan mic lagi untuk mulai" : "Mode Normal aktif · tekan mic lagi untuk mulai");
    } else {
      showToast(next ? "Mode Bising / Ada Musik aktif (hanya suara dekat kasir)" : "Mode Normal aktif");
    }
  };

  const toggleChime = () => {
    const next = !chimeOn;
    setChimeOn(next);
    try { localStorage.setItem(CHIME_KEY, next ? "1" : "0"); } catch {}
    if (next) playSoftChime("success");
  };

  const flushNow = () => {
    voice.commitInterim();
    batcherRef.current?.flush("manual");
  };

  const recovering = voice.status === "recovering";
  const connecting = voice.status === "starting";
  const waiting = voice.status === "waiting";
  useEffect(() => { if (voice.error) showToast(voice.error); }, [voice.error, showToast]);
  useEffect(() => { if (voice.notice) showToast(voice.notice); }, [voice.notice, showToast]);
  const processingSpeech = voice.processing > 0;
  const listeningLabel = processingSpeech ? "Memproses…" : recovering ? "Menyambungkan ulang…" : connecting ? "Menyiapkan mikrofon…" : waiting ? "Mikrofon aktif…" : "Mendengarkan…";

  const submitTyped = () => {
    const transcript = typed.trim();
    if (!transcript) return;
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `batch-${Date.now().toString(36)}`;
    enqueueBatch({ id, transcript, createdAt: new Date().toISOString(), typed: true });
    setTyped("");
  };

  const openManualFromBatch = async (batch: VoiceBatchRecord) => {
    const first = catalog[0];
    if (!first) return showToast("Tambahkan menu di Pengaturan dulu.");
    if (processingRef.current.has(batch.id)) return;
    processingRef.current.add(batch.id);
    try {
      const { transactions, replayed } = await api.saveVoiceBatch({
        batchId: batch.id, at: batch.createdAt, transcript: batch.transcript, catalog,
        entries: [{
          type: batch.forcedType || "sale",
          items: [{ menuId: first.id, name: first.name, qty: 1, price: first.price }],
          unmatched: batch.unmatched?.length ? batch.unmatched : [batch.transcript.slice(0, 120)],
          reviewStatus: "pending", batchSummary: "Pilih menu manual",
        }],
      });
      if (!batch.typed) logVoiceEvent({ id: batch.id, stage: "batch", status: "pending", reason: "Pilihan manual",
        transcript: batch.transcript.slice(0, 4000), clips: batch.clips });
      setList(current => [...transactions.filter(tx => !current.some(item => item.id === tx.id)), ...current]);
      commitBatches(current => current.map(item => item.id === batch.id ? {
        ...item, status: "ready", transactionId: transactions[0].id, error: undefined,
      } : item));
      showToast(replayed ? "Batch sudah tersimpan. Cek catatan sebelumnya." : "Silakan pilih menu di bagian Perlu dicek");
    } catch (cause) {
      showToast((cause as Error).message || "Gagal membuat kartu review");
    } finally {
      processingRef.current.delete(batch.id);
    }
  };

  const dismissBatch = (batchId: string) => {
    commitBatches((current) => current.filter((item) => item.id !== batchId));
  };

  const pending = batches.filter((batch) => batch.status === "summarizing" || batch.status === "queued").length;

  const reviews = list.filter(needsVoiceReview);
  const confirmed = list.filter((t) => !needsVoiceReview(t));
  const page = usePaged(confirmed, 8, 10);
  const sales = confirmed.filter((t) => t.type === "sale");
  const staff = confirmed.filter((t) => t.type === "staff_meal");

  const confirmAllReviews = async () => {
    if (!reviews.length || confirmingAll) return;
    setConfirmingAll(true);
    let ok = 0;
    const confirmedIds: string[] = [];
    try {
      for (const tx of reviews) {
        if (!tx.items.length || tx.unmatched?.includes(HISTORY_REVIEW)) continue;
        const next = await api.updateTransaction(tx.id, {
          reviewStatus: "confirmed",
          unmatched: [],
        });
        setList((current) => current.map((item) => item.id === next.id ? next : item));
        confirmedIds.push(next.id);
        ok++;
      }
      if (confirmedIds.length > 0) {
        markFresh(confirmedIds);
        if (chimeRef.current) playSoftChime("success");
      }
      showToast(`${ok} catatan dikonfirmasi.${ok < reviews.length ? " Periksa sisanya satu per satu." : ""}`);
    } catch (cause) {
      showToast((cause as Error).message || "Sebagian gagal dikonfirmasi");
    } finally {
      setConfirmingAll(false);
    }
  };

  const openEdit = (t: Transaction) => { setEditing(t.id); setDraft({ items: t.items.map((x) => ({ ...x })), type: t.type }); };
  const saveEdit = async () => {
    if (!editing || !draft) return;
    if (!draft.items.length) return remove(editing);
    try {
      const usesCatalog = draft.items.some((item) => Boolean(item.menuId));
      const t = await api.updateTransaction(editing, {
        items: draft.items,
        type: draft.type,
        ...(usesCatalog && catalog.length ? { catalog } : {}),
      });
      setList((l) => l.map((x) => (x.id === t.id ? t : x)));
      setEditing(null);
      showToast("Sip, catatan diperbarui");
    } catch (cause) {
      showToast((cause as Error).message || "Gagal menyimpan perubahan");
    }
  };
  const remove = async (id: string) => {
    try {
      await api.deleteTransaction(id);
      setList((l) => l.filter((x) => x.id !== id));
      setEditing(null);
      showToast("Oke, catatan dihapus");
    } catch (cause) {
      showToast((cause as Error).message || "Gagal menghapus catatan");
    }
  };

  const visibleBatches = batches.filter((batch) => batch.status !== "ready" && batch.status !== "ignored").slice(0, 6);

  // Tokenize catalog words for real-time menu highlighting inside live transcript
  const catalogKeywords = useMemo(() => {
    const words = new Set<string>();
    for (const item of catalog) {
      for (const w of item.name.toLowerCase().split(/\s+/)) {
        const clean = w.replace(/[^a-z0-9]/g, "");
        if (clean.length >= 3) words.add(clean);
      }
    }
    return words;
  }, [catalog]);

  const liveTranscriptSnippet = useMemo(() => {
    const trimmed = voice.transcript.trim();
    if (!trimmed) return "";
    return trimmed.length > 150 ? "…" + trimmed.slice(-150) : trimmed;
  }, [voice.transcript]);

  const renderHighlightedTranscript = (snippet: string) => {
    return snippet.split(/(\s+)/).map((part, idx) => {
      if (!part.trim()) return part;
      const clean = part.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (/^(qris|kris|transfer|tunai|cash)$/.test(clean)) {
        return <span key={idx} className="dock-hl-pay">{part}</span>;
      }
      if (catalogKeywords.has(clean) || QTY_WORDS.has(clean) || /^\d+$/.test(clean)) {
        return <span key={idx} className="dock-hl-menu">{part}</span>;
      }
      return <span key={idx}>{part}</span>;
    });
  };

  const dockExpanded = voice.listening && (Boolean(liveTranscriptSnippet) || flushDeadline !== null || pending > 0 || processingSpeech);

  return (
    <div className={`split owner-screen ${voice.listening ? "is-listening" : ""}`}>
      <div className="stack">
        <VoiceDebugOverlay />

        {/* Mode segmented pill + compact voice settings gear */}
        <div className="owner-mode-row">
          <div className="seg" role="radiogroup" aria-label="Jenis catatan">
            <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
            <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
          </div>
          <button
            type="button"
            className="owner-gear-btn"
            aria-label="Pengaturan suara"
            title="Pengaturan suara"
            onClick={() => setSettingsOpen(true)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
          </button>
        </div>

        {/* OPSI A: Seamless Cardless Ambient Orb (shown when idle; auto-morphs to Floating Dock when listening) */}
        {!voice.listening && (
          <section className="owner-orb-stage" aria-label="Kontrol mikrofon handsfree">
            <div className="owner-orb-wrap">
              <span className="owner-orb-ring owner-orb-ring-2" aria-hidden />
              <span className="owner-orb-ring owner-orb-ring-1" aria-hidden />
              <button
                type="button"
                className="owner-orb-btn"
                role="switch"
                aria-checked={false}
                aria-label="Catat Seharian"
                onClick={toggle}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              </button>
            </div>
            <div className="owner-orb-copy">
              <div className="owner-orb-title">Ketuk untuk mulai catat</div>
              <p className="owner-orb-sub">Taruh HP di meja kasir. Sebut dengar &amp; catat pesanan otomatis.</p>
            </div>
            {silero && typeof download === "number" && (
              <div className="owner-silero-pill" role="status">
                <span>Menyiapkan filter suara {Math.floor(download * 100 / SILERO_BYTES)}%</span>
              </div>
            )}
            {voice.error && <div className="small" style={{ color: "var(--red)", marginTop: 4 }}>{voice.error}</div>}
          </section>
        )}

        {/* SUMMARY HERO: Always visible near top */}
        <section className="owner-summary-card">
          <div className="owner-summary-top">
            <div>
              <div className="small muted">Total penjualan hari ini</div>
              <div className="owner-summary-amount-row">
                <strong className="owner-summary-amount">{rupiah(sales.reduce((s, t) => s + t.total, 0))}</strong>
                {sessionNewCount > 0 && (
                  <span className="owner-new-pill">+{sessionNewCount} baru</span>
                )}
              </div>
            </div>
            <div className="owner-summary-meta">
              <span className="small muted">{confirmed.length} tercatat{reviews.length ? ` · ${reviews.length} perlu cek` : ""}</span>
              {voice.listening && (
                <span className="owner-live-chip">
                  <span className="listen-live-dot" aria-hidden />
                  Aktif
                </span>
              )}
            </div>
          </div>
          {staff.length > 0 && (
            <div className="small muted" style={{ marginTop: 6 }}>
              Konsumsi karyawan {rupiah(staff.reduce((s, t) => s + t.total, 0))} (biaya, tidak ditagih)
            </div>
          )}
        </section>

        {/* PERLU DICEK: Directly below summary when present */}
        {reviews.length > 0 && (
          <section className="card stack">
            <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
              <div>
                <div className="section-title" style={{ margin: 0 }}>Perlu dicek ({reviews.length})</div>
                <p className="small muted" style={{ margin: "2px 0 0" }}>Ada kata yang belum pasti. Cek cepat lalu konfirmasi.</p>
              </div>
              {reviews.length > 1 && (
                <button className="btn btn-soft compact-btn" type="button" disabled={confirmingAll} onClick={confirmAllReviews}>
                  {confirmingAll ? "Menyimpan…" : "Konfirmasi semua"}
                </button>
              )}
            </div>
            {reviews.map((transaction) => <VoiceReviewCard key={transaction.id} transaction={transaction} catalog={catalog} onSaved={(next) => {
              setList((current) => next.reviewStatus === "discarded" ? current.filter((item) => item.id !== next.id) : current.map((item) => item.id === next.id ? next : item));
              if (next.reviewStatus === "confirmed") {
                markFresh([next.id]);
                if (chimeRef.current) playSoftChime("success");
              }
              showToast(next.reviewStatus === "confirmed" ? "Catatan sudah dihitung" : "Catatan dibuang");
            }} />)}
          </section>
        )}

        {/* ANTREAN UCAPAN (only when queued/summarizing/failed) */}
        {visibleBatches.length > 0 && (
          <section className="card stack" aria-labelledby="batch-title">
            <div>
              <div className="section-title" id="batch-title" style={{ margin: 0 }}>Antrean ucapan</div>
              <p className="small muted" style={{ margin: "2px 0 0" }}>Teks asli tetap aman meski jaringan lambat.</p>
            </div>
            <div className="batch-list">
              {visibleBatches.map((batch) => (
                <article className={`batch-entry is-${batch.status}`} key={batch.id}>
                  <div className="row between">
                    <time className="small muted" dateTime={batch.createdAt}>{jam(batch.createdAt)}</time>
                    <span className={`tag batch-status is-${batch.status}`}>
                      {batch.status === "failed" ? "Perlu dipilih" : batch.status === "summarizing" ? "Memproses…" : "Menunggu"}
                    </span>
                  </div>
                  <p className="batch-transcript">“{batch.transcript}”</p>
                  {batch.error && <p className="field-error" role="alert">{batch.error}</p>}
                  {batch.status === "failed" && (
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <button className="btn btn-soft compact-btn" type="button" onClick={() => void openManualFromBatch(batch)}>Pilih menu manual</button>
                      <button className="btn btn-ghost compact-btn" type="button" onClick={() => void processBatch(batch.id)}>Coba lagi</button>
                      <button className="btn btn-ghost compact-btn" type="button" onClick={() => dismissBatch(batch.id)}>Abaikan</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {/* CATATAN HARI INI: Scannable Mini-Cards */}
        <section className="stack" style={{ gap: 10 }}>
          <div className="row between" style={{ paddingInline: 2 }}>
            <div className="section-title" style={{ margin: 0 }}>Catatan hari ini</div>
            <button
              type="button"
              className="owner-text-btn"
              onClick={() => setShowManualInput((prev) => !prev)}
            >
              {showManualInput ? "Tutup ketik" : "+ Ketik manual"}
            </button>
          </div>

          {showManualInput && (
            <div className="card stack owner-type-card">
              <form className="type-row owner-type-row" onSubmit={(event) => { event.preventDefault(); submitTyped(); }}>
                <label className="sr-only" htmlFor="owner-transcript">Ketik ucapan penjualan</label>
                <input id="owner-transcript" className="field" type="text" autoComplete="off" placeholder="Ketik cepat: nasi 2, rendang 1…" value={typed} onChange={(event) => setTyped(event.target.value)} />
                <button className="btn btn-soft" type="submit" disabled={!typed.trim()}>Catat</button>
              </form>
              <div className="owner-sample-row">
                {SAMPLES.slice(0, 3).map((s) => (
                  <button key={s} type="button" className="owner-sample-chip" onClick={() => setTyped(s)}>“{s}”</button>
                ))}
              </div>
            </div>
          )}

          {confirmed.length === 0 && reviews.length === 0 && (
            <div className="card">
              <Empty>Belum ada catatan hari ini. Ketuk mikrofon di atas, sebut penjualannya.</Empty>
            </div>
          )}

          <div className="owner-tx-feed">
            {page.visible.map((t) => editing === t.id && draft ? (
              <div key={t.id} className="card stack" style={{ padding: 14 }}>
                {t.transcript && <p className="small muted" style={{ margin: 0 }}>Ucapan asli: “{t.transcript}”</p>}
                <div className="seg">
                  <button type="button" className={draft.type === "sale" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "sale" })}>Penjualan</button>
                  <button type="button" className={draft.type === "staff_meal" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "staff_meal" })}>Karyawan</button>
                </div>
                <OrderLines items={draft.items} onChange={(items) => setDraft({ ...draft, items })} />
                {catalog.length > 0 && (
                  <select className="field" value="" aria-label="Tambah menu ke catatan" onChange={(event) => {
                    const menu = catalog.find((m) => m.id === event.target.value);
                    if (!menu) return;
                    setDraft({ ...draft, items: mergeItems(draft.items, [{ menuId: menu.id, name: menu.name, qty: 1, price: menu.price }]) });
                  }}>
                    <option value="">+ Tambah menu lain…</option>
                    {catalog.map((m) => <option key={m.id} value={m.id}>{m.name} ({rupiah(m.price)})</option>)}
                  </select>
                )}
                <div className="row">
                  <button className="btn btn-primary" onClick={saveEdit}>Simpan {rupiah(sumItems(draft.items))}</button>
                  <button className="btn btn-ghost" onClick={() => setEditing(null)}>Batal</button>
                  <button className="btn btn-ghost" style={{ color: "var(--red)" }} onClick={() => remove(t.id)}>Hapus</button>
                </div>
              </div>
            ) : (
              <button
                key={t.id}
                type="button"
                className={`owner-tx-card ${freshIds.includes(t.id) ? "is-fresh" : ""}`}
                onClick={() => openEdit(t)}
                aria-label={`Ubah catatan ${jam(t.at)}`}
              >
                <div className="owner-tx-head">
                  <div className="owner-tx-badges">
                    <time className="owner-tx-time" dateTime={t.at}>{jam(t.at)}</time>
                    {t.paymentMethod === "tunai" && <span className="tag tag-sale">Tunai</span>}
                    {t.paymentMethod === "qris" && <span className="tag tag-modal">QRIS</span>}
                    {t.type === "staff_meal" && <span className="tag tag-staff"><Icon name="utensils" size={10} /> Karyawan</span>}
                    {t.source === "kasir" && <span className="tag tag-bahan">Kasir</span>}
                  </div>
                  <strong className="owner-tx-total">{rupiah(t.total)}</strong>
                </div>
                <div className="owner-tx-chips">
                  {t.items.length > 0 ? t.items.map((item, idx) => (
                    <span key={`${t.id}-it-${idx}`} className="owner-tx-chip">
                      <span className="owner-tx-qty">{item.qty}×</span> {item.name}
                    </span>
                  )) : (
                    <span className="small muted">{t.batchSummary || t.transcript || "Tanpa rincian"}</span>
                  )}
                </div>
              </button>
            ))}
            <LoadMore hasMore={page.hasMore} loading={page.loading} rest={page.rest} onMore={page.more} />
          </div>
        </section>

        {/* TUTUP HARI: Cleanly placed at bottom of flow */}
        <section className="close-shortcut">
          <div>
            <strong>Tutup Hari</strong>
            <p>Rekap penjualan dan tunai/QRIS hari ini.</p>
          </div>
          <Link className="btn btn-primary compact-btn" href="/close">Buka</Link>
        </section>
      </div>

      {/* OPSI B: Dynamic Island Floating Voice Bar (appears when listening) */}
      {voice.listening && (
        <div className="owner-voice-dock" role="region" aria-label="Kontrol suara aktif" aria-live="polite">
          <div className={`owner-dock-pill ${dockExpanded ? "is-expanded" : ""}`}>
            {dockExpanded && (
              <div className="owner-dock-transcript">
                <div className="row between" style={{ gap: 8 }}>
                  <span className="owner-dock-phase">
                    {pending > 0 || processingSpeech
                      ? "Merangkum pesanan…"
                      : flushDeadline !== null
                        ? `Mencatat otomatis dalam ${Math.max(1, Math.ceil((flushDeadline - countdownNow) / 1000))}d…`
                        : "Menangkap suara…"}
                  </span>
                  {liveTranscriptSnippet && (
                    <button type="button" className="owner-dock-flush" onClick={flushNow}>
                      Catat sekarang
                    </button>
                  )}
                </div>
                {liveTranscriptSnippet ? (
                  <p className="owner-dock-quote">“{renderHighlightedTranscript(liveTranscriptSnippet)}”</p>
                ) : (
                  <p className="owner-dock-quote is-muted">
                    {pending > 0 ? "Menyimpan catatan ke daftar hari ini…" : `Otomatis simpan saat hening ${QUIET_SECONDS}d.`}
                  </p>
                )}
              </div>
            )}

            <div className="owner-dock-bar">
              <button
                type="button"
                className="owner-dock-mic"
                role="switch"
                aria-checked={true}
                aria-label="Hentikan catat otomatis"
                onClick={toggle}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <rect x="6" y="6" width="12" height="12" rx="2.5" />
                </svg>
              </button>

              <div className="owner-dock-status">
                <span className="owner-dock-wave" aria-hidden>
                  <i /><i /><i /><i /><i />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="owner-dock-label">{listeningLabel}</div>
                  <div className="owner-dock-sub">
                    Hands-free{voice.wakeLocked ? " · Layar aktif" : ""} · {noisyMode ? "Filter musik" : "Filter bising"}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="owner-dock-gear"
                aria-label="Pengaturan suara"
                onClick={() => setSettingsOpen(true)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VOICE SETTINGS BOTTOM SHEET */}
      {settingsOpen && (
        <div className="sheet-layer" onClick={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false); }}>
          <div className="edit-sheet stack" role="dialog" aria-modal="true" aria-label="Pengaturan suara">
            <div className="row between">
              <h2 style={{ margin: 0, fontSize: 19 }}>Pengaturan suara</h2>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => setSettingsOpen(false)}>Tutup</button>
            </div>

            <div className="noise-row">
              <div className="noise-meta">
                <span className="noise-icon" aria-hidden>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    <path d="M19 5a9 9 0 0 1 0 14" />
                  </svg>
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="small bold">Mode bising / musik</div>
                  <div className="small muted">
                    {noisyMode ? "Aktif — suara jauh & musik diredam" : "Matikan penguat suara jauh"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={noisyMode}
                aria-label="Mode lingkungan berisik atau ada musik"
                className={`switch ${noisyMode ? "on" : ""}`}
                onClick={toggleNoisyMode}
              />
            </div>

            <div className="noise-row">
              <div style={{ flex: 1, minWidth: 0, marginRight: 12 }}>
                <div className="small bold">Saring suara sekitar (AI)</div>
                <div className="small muted" role="status">
                  {!silero ? "Nonaktif · memakai detektor standar"
                    : download === "failed" ? "Unduhan gagal. Detektor standar tetap tersedia."
                    : typeof download === "number" ? `Menyiapkan filter AI · ${Math.floor(download * 100 / SILERO_BYTES)}% (${(download / 1e6).toFixed(1)} / ${(SILERO_BYTES / 1e6).toFixed(1)} MB)`
                    : !voice.listening ? "Siap di perangkat · nyalakan mikrofon"
                    : voice.engine !== "vad" ? "Tidak tersedia di mode ini"
                    : voice.sileroStatus === "active" ? "Aktif menyaring di perangkat"
                    : voice.sileroStatus === "loading" ? "Memuat filter AI · detektor standar aktif"
                    : "Detektor standar aktif"}
                </div>
                {silero && typeof download === "number" && (
                  <progress aria-label="Unduhan filter suara" value={download} max={SILERO_BYTES}
                    style={{ width: "100%", height: 8, accentColor: "var(--brand)", marginTop: 4 }} />
                )}
                {silero && download === "failed" && (
                  voice.listening ? <div className="small muted">Matikan mikrofon untuk mencoba lagi.</div>
                    : <button type="button" className="btn btn-ghost compact-btn" style={{ marginTop: 6 }} onClick={() => { releaseSilero(); setDownload(0); setRetryDownload(n => n + 1); }}>Coba unduh lagi</button>
                )}
              </div>
              <button type="button" role="switch" aria-label="Saring suara sekitar" aria-checked={silero}
                className={`switch ${silero ? "on" : ""}`}
                onClick={() => {
                  if (voice.listening) return showToast("Matikan mikrofon dulu untuk mengganti detektor.");
                  const next = !silero;
                  if (!next) releaseSilero();
                  setDownload(0);
                  setSilero(next);
                  try { localStorage.setItem(SILERO_KEY, next ? "1" : "0"); } catch {}
                }}
              />
            </div>

            <div className="noise-row">
              <div style={{ flex: 1, minWidth: 0, marginRight: 12 }}>
                <div className="small bold">Bunyi “ting!” saat tercatat</div>
                <div className="small muted">Tanda suara lembut tiap pesanan berhasil dicatat</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={chimeOn}
                aria-label="Bunyi notifikasi saat pesanan tercatat"
                className={`switch ${chimeOn ? "on" : ""}`}
                onClick={toggleChime}
              />
            </div>

            <VoiceHistory listening={voice.listening} onReplay={(entry, transcript) => {
              const profile = getStoreProfile();
              if (businessDateForInstant(new Date(entry.createdAt), profile) !== businessDateForInstant(new Date(), profile)) {
                showToast("Teks tersimpan. Hanya pesanan hari usaha ini yang bisa diproses ulang.");
                return;
              }
              if (processingRef.current.has(entry.id) || batchesRef.current.some(b => b.id === entry.id && b.status === "ready")) {
                showToast("Ucapan sudah dicatat atau sedang diproses.");
                return;
              }
              enqueueBatch({ id: entry.id, transcript, createdAt: new Date(entry.createdAt).toISOString(),
                clips: entry.clips, fromHistory: true, lowConfidence: true });
              setSettingsOpen(false);
              showToast("Koreksi diproses untuk ditinjau.");
            }} />
          </div>
        </div>
      )}

      {toastNode}
    </div>
  );
}
