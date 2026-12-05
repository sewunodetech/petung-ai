"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { VoiceDebugOverlay } from "@/components/VoiceDebugOverlay";
import { logVoiceDebug } from "@/lib/voice-debug";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { LoadMore, usePaged } from "@/components/LoadMore";
import { VoiceReviewCard } from "@/components/VoiceReviewCard";
import { businessDateForInstant, businessInterval, needsVoiceReview } from "@/lib/closing";
import { getActiveCatalog, getStoreProfile, subscribeStore } from "@/lib/store";
import { QUIET_SECONDS, TranscriptBatcher, type TranscriptBatch } from "@/lib/transcript-batcher";
import { loadVoiceBatches, saveVoiceBatches, type VoiceBatchRecord } from "@/lib/voice-batches";

const SAMPLES = [
  "nasi dua rendang satu ayam pop satu es teh dua",
  "nasi satu dendeng balado satu daun singkong satu",
  "makan karyawan nasi tiga gulai ikan dua telur balado satu",
];

export default function Owner() {
  const [forceStaff, setForceStaff] = useState(false);
  const [list, setList] = useState<Transaction[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ items: LineItem[]; type: Transaction["type"] } | null>(null);
  const [typed, setTyped] = useState("");
  const [catalog, setCatalog] = useState(getActiveCatalog);
  const [batches, setBatches] = useState<VoiceBatchRecord[]>([]);
  const batchesRef = useRef<VoiceBatchRecord[]>([]);
  const forceStaffRef = useRef(forceStaff);
  const batcherRef = useRef<TranscriptBatcher | null>(null);
  const clearVoiceRef = useRef<() => void>(() => undefined);
  const processingRef = useRef(new Set<string>());
  const { show: showToast, node: toastNode } = useToast();
  forceStaffRef.current = forceStaff;

  const refresh = useCallback(async () => {
    const profile = getStoreProfile();
    const date = businessDateForInstant(new Date(), profile);
    const interval = businessInterval(date, profile);
    const all = await api.listTransactions({ from: interval.start.toISOString(), to: interval.end.toISOString() });
    setList(all.filter((t) => (t.type === "sale" || t.type === "staff_meal") && t.reviewStatus !== "discarded" && !(profile.onboardingComplete && t.isDemo)));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => subscribeStore(() => { setCatalog(getActiveCatalog()); refresh(); }), [refresh]);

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
  }, []);

  const processBatch = useCallback(async (batchId: string) => {
    if (processingRef.current.has(batchId)) return;
    const batch = batchesRef.current.find((item) => item.id === batchId);
    if (!batch || batch.status === "ready") return;
    processingRef.current.add(batchId);
    commitBatches((current) => current.map((item) => item.id === batchId ? { ...item, status: "summarizing", error: undefined } : item));
    try {
      const activeCatalog = getActiveCatalog();
      if (!activeCatalog.length) throw new Error("Katalog aktif kosong. Tambahkan menu di Pengaturan.");
      logVoiceDebug(`POST summarize ${batch.transcript.length} chars`);
      const started = Date.now();
      const result = await api.summarizeOwnerBatch({ batchId, text: batch.transcript, catalog: activeCatalog });
      logVoiceDebug(`summarize ok ${Date.now() - started}ms, ${result.items.length} items, ${result.unmatched.length} unmatched`);
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, summary: result.summary, items: result.items, unmatched: result.unmatched,
      } : item));
      if (!result.items.length) throw new Error("AI belum menemukan menu aktif. Transkrip tetap tersimpan untuk dicoba lagi.");
      const type = batch.forcedType || result.kind;
      const tx = await api.createTransaction({
        type, at: batch.createdAt, items: result.items, source: "voice", transcript: batch.transcript,
        note: type === "staff_meal" ? "Konsumsi karyawan" : undefined,
        unmatched: result.unmatched, reviewStatus: "pending", batchId, batchSummary: result.summary,
        catalog: activeCatalog,
      });
      setList((current) => current.some((item) => item.id === tx.id) ? current : [tx, ...current]);
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, status: "ready", transactionId: tx.id, error: undefined,
      } : item));
      showToast("Satu batch masuk antrean cek sebelum dihitung");
    } catch (cause) {
      const message = (cause as Error).message || "Gagal memproses batch";
      logVoiceDebug(`batch failed: ${message}`);
      showToast(`Batch gagal: ${message}. Transkrip disimpan, coba lagi.`);
      commitBatches((current) => current.map((item) => item.id === batchId ? {
        ...item, status: "failed", error: message,
      } : item));
    } finally {
      processingRef.current.delete(batchId);
    }
  }, [commitBatches, showToast]);

  const enqueueBatch = useCallback((batch: TranscriptBatch) => {
    clearVoiceRef.current();
    const record: VoiceBatchRecord = {
      ...batch, status: "queued", forcedType: forceStaffRef.current ? "staff_meal" : undefined,
    };
    commitBatches((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    void processBatch(record.id);
  }, [commitBatches, processBatch]);

  useEffect(() => {
    const batcher = new TranscriptBatcher({ onBatch: enqueueBatch, onDebug: logVoiceDebug });
    batcherRef.current = batcher;
    return () => {
      batcher.dispose();
      batcherRef.current = null;
    };
  }, [enqueueBatch]);

  const voice = useVoice({
    continuous: true,
    onFinal: (text, recovered) => recovered ? batcherRef.current?.addRecovered(text) : batcherRef.current?.addFinal(text),
    onSpeechActivity: () => batcherRef.current?.activity(),
    onStopped: () => batcherRef.current?.stop(),
  });
  clearVoiceRef.current = voice.clearTranscript;
  const toggle = () => { if (voice.listening) voice.stop(); else void voice.start(); };
  const recovering = voice.status === "recovering";
  const connecting = voice.status === "starting";
  const waiting = voice.status === "waiting";
  useEffect(() => { if (voice.error) showToast(voice.error); }, [voice.error, showToast]);
  useEffect(() => { if (voice.notice) showToast(voice.notice); }, [voice.notice, showToast]);
  const processingSpeech = voice.processing > 0;
  const listeningLabel = processingSpeech ? "Memproses…" : recovering ? "Menyambungkan ulang…" : connecting ? "Menyiapkan mikrofon…" : waiting ? "Mikrofon aktif…" : "Lagi dengerin…";
  const submitTyped = () => {
    const transcript = typed.trim();
    if (!transcript) return;
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `batch-${Date.now().toString(36)}`;
    enqueueBatch({ id, transcript, createdAt: new Date().toISOString() });
    setTyped("");
  };

  const pending = batches.filter((batch) => batch.status === "summarizing" || batch.status === "queued").length;

  const page = usePaged(list, 8, 10);
  const sales = list.filter((t) => t.type === "sale" && !needsVoiceReview(t));
  const staff = list.filter((t) => t.type === "staff_meal" && !needsVoiceReview(t));
  const reviews = list.filter(needsVoiceReview);

  const openEdit = (t: Transaction) => { setEditing(t.id); setDraft({ items: t.items.map((x) => ({ ...x })), type: t.type }); };
  const saveEdit = async () => {
    if (!editing || !draft) return;
    if (!draft.items.length) return remove(editing);
    const t = await api.updateTransaction(editing, { items: draft.items, type: draft.type });
    setList((l) => l.map((x) => (x.id === t.id ? t : x)));
    setEditing(null);
    showToast("Sip, catatan diperbarui");
  };
  const remove = async (id: string) => {
    await api.deleteTransaction(id);
    setList((l) => l.filter((x) => x.id !== id));
    setEditing(null);
    showToast("Oke, catatan dihapus");
  };

  return (
    <div className="split">
      <div className="stack">
        <section className="card stack">
          <button type="button" className={`listen-card ${voice.status === "listening" ? "on" : ""}`} role="switch" aria-checked={voice.listening} aria-label="Catat Seharian" onClick={toggle}>
            <span className="listen-icon" aria-hidden>
              {voice.listening ? (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
              ) : (
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              )}
            </span>
            <span className="listen-text">
              <span className="listen-title">{voice.listening ? listeningLabel : "Mulai dengar"}</span>
              <span className="listen-sub">{recovering ? "Pengenalan suara terputus. Sedang mencoba lagi…" : waiting ? "Bicara sekarang. Menunggu hasil pengenalan suara browser…" : processingSpeech ? "Mengubah suara jadi teks. Mic tetap mendengarkan." : voice.listening ? `Batch dikirim setelah ${QUIET_SECONDS} detik hening. Ketuk untuk berhenti.` : "Mic tetap aktif di layar ini. Bicara alami tanpa kata pemicu."}</span>
            </span>
            {voice.status === "listening" && <span className="eq" aria-hidden><i /><i /><i /><i /></span>}
          </button>
          {(pending > 0 || voice.error) && (
            <div className="stack" style={{ gap: 4 }}>
              {pending > 0 && <div className="row small muted"><span className="spinner" /> Mencatat…</div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          )}
          <VoiceDebugOverlay />
          <div className="seg" role="radiogroup" aria-label="Jenis catatan">
              <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
              <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
          </div>
          <form className="type-row owner-type-row" onSubmit={(event) => { event.preventDefault(); submitTyped(); }}>
            <label className="sr-only" htmlFor="owner-transcript">Ketik ucapan penjualan</label>
            <input id="owner-transcript" className="field" type="text" autoComplete="off" placeholder="Ketik ucapan untuk uji…" value={typed} onChange={(event) => setTyped(event.target.value)} />
            <button className="btn btn-soft" type="submit" disabled={!typed.trim()}>Catat</button>
          </form>
          <div className="row" style={{ flexWrap: "nowrap", overflowX: "auto", gap: 6, scrollbarWidth: "none" }}>
            <span className="small muted bold" style={{ flex: "none" }}>Coba:</span>
            {SAMPLES.slice(0, 3).map((s) => (
              <button key={s} type="button" className="btn btn-ghost small" style={{ minHeight: 40, padding: "4px 10px", flex: "none", maxWidth: 220, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} onClick={() => setTyped(s)}>“{s}”</button>
            ))}
          </div>
        </section>

        {batches.length > 0 && (
          <section className="card stack" aria-labelledby="batch-title">
            <div>
              <div className="section-title" id="batch-title" style={{ margin: 0 }}>Batch transkrip</div>
              <p className="small muted">Satu ringkasan per jeda {QUIET_SECONDS} detik. Teks asli tetap tersimpan.</p>
            </div>
            <div className="batch-list">
              {batches.slice(0, 12).map((batch) => (
                <article className={`batch-entry is-${batch.status}`} key={batch.id}>
                  <div className="row between">
                    <time className="small muted" dateTime={batch.createdAt}>{jam(batch.createdAt)}</time>
                    <span className={`tag batch-status is-${batch.status}`}>
                      {batch.status === "ready" ? "Siap ditinjau" : batch.status === "failed" ? "Gagal" : batch.status === "summarizing" ? "Diringkas AI" : "Menunggu"}
                    </span>
                  </div>
                  {batch.summary && <strong className="batch-summary">{batch.summary}</strong>}
                  <p className="batch-transcript">“{batch.transcript}”</p>
                  {batch.items && batch.items.length > 0 && <p className="small muted">{batch.items.map((item) => `${item.name} ×${item.qty}`).join(", ")}</p>}
                  {batch.error && <p className="field-error" role="alert">{batch.error}</p>}
                  {batch.status === "failed" && (
                    <button className="btn btn-ghost compact-btn" type="button" onClick={() => void processBatch(batch.id)}>Coba ringkas lagi</button>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        <section className="close-shortcut">
          <div>
            <strong>Tutup Hari & cek stok</strong>
            <p>Review suara yang belum pasti, lalu cocokkan stok fisik.</p>
          </div>
          <Link className="btn btn-primary compact-btn" href="/close">Buka</Link>
        </section>

        {reviews.length > 0 && (
          <section className="card stack">
            <div>
              <div className="section-title" style={{ margin: 0 }}>Perlu ditinjau ({reviews.length})</div>
              <p className="small muted">Belum masuk total sampai dikonfirmasi. Mic tetap bisa dipakai.</p>
            </div>
            {reviews.map((transaction) => <VoiceReviewCard key={transaction.id} transaction={transaction} catalog={catalog} onSaved={(next) => {
              setList((current) => next.reviewStatus === "discarded" ? current.filter((item) => item.id !== next.id) : current.map((item) => item.id === next.id ? next : item));
              showToast(next.reviewStatus === "confirmed" ? "Catatan sudah dihitung" : "Catatan dibuang");
            }} />)}
          </section>
        )}

        <section className="card">
          <div className="row between" style={{ alignItems: "baseline" }}>
            <div className="section-title" style={{ margin: 0 }}>Transkrip hari ini</div>
            <span className="small muted">{list.length} catatan · {reviews.length} menunggu</span>
          </div>
          <div className="row between small" style={{ margin: "6px 0 4px" }}>
            <span className="muted">Total penjualan hari ini</span>
            <span className="bold" style={{ fontSize: 15 }}>{rupiah(sales.reduce((s, t) => s + t.total, 0))}</span>
          </div>
          {staff.length > 0 && <div className="small muted" style={{ marginBottom: 4 }}>Konsumsi karyawan {rupiah(staff.reduce((s, t) => s + t.total, 0))} (biaya, tidak ditagih)</div>}
          {voice.listening && (
            <div className="tx-live" aria-live="polite">
              <span className="tx-dot" aria-hidden />
              <span>{voice.transcript || (recovering || connecting || waiting || processingSpeech ? listeningLabel : "Mendengarkan…")}</span>
            </div>
          )}
          {list.length === 0 && <Empty>Belum ada catatan hari ini. Nyalakan mic, sebut penjualannya</Empty>}
          <div className="chat-scroll">
            {page.visible.filter((t) => !needsVoiceReview(t)).map((t) => editing === t.id && draft ? (
              <div key={t.id} className="stack" style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="seg">
                  <button type="button" className={draft.type === "sale" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "sale" })}>Penjualan</button>
                  <button type="button" className={draft.type === "staff_meal" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "staff_meal" })}>Karyawan</button>
                </div>
                <OrderLines items={draft.items} onChange={(items) => setDraft({ ...draft, items })} />
                <div className="row">
                  <button className="btn btn-primary" onClick={saveEdit}>Simpan {rupiah(sumItems(draft.items))}</button>
                  <button className="btn btn-ghost" onClick={() => setEditing(null)}>Batal</button>
                  <button className="btn btn-ghost" style={{ color: "var(--red)" }} onClick={() => remove(t.id)}>Hapus</button>
                </div>
              </div>
            ) : (
              <button key={t.id} type="button" className="tx-row" onClick={() => openEdit(t)} aria-label={`Ubah catatan ${jam(t.at)}`}>
                <time className="tx-time" dateTime={t.at}>{jam(t.at)}</time>
                <span style={{ minWidth: 0 }}>
                  <span className="tx-text">{t.transcript || t.items.map((i) => `${i.name} ${i.qty}`).join(", ")}</span>
                  <span className="tx-meta" style={{ display: "block" }}>
                    {t.type === "staff_meal" && <span className="tag tag-staff"><Icon name="utensils" size={10} /> Karyawan</span>}
                    {t.source === "kasir" && <span className="tag tag-modal">Kasir</span>}
                    {t.items.map((i) => `${i.name} x${i.qty}`).join(", ")} · {rupiah(t.total)}
                  </span>
                </span>
              </button>
            ))}
            <LoadMore hasMore={page.hasMore} loading={page.loading} rest={page.rest} onMore={page.more} />
          </div>
        </section>
      </div>
      {toastNode}
    </div>
  );
}
