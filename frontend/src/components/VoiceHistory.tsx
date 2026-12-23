"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clearHistory, enableHistory, historyEnabled, historyRequest, outcomes, type HistoryEntry } from "@/lib/voice-events";
import { API_MODE } from "@/lib/api";
import { audioDatasetEnabled, enableAudioDataset } from "@/lib/stt-audio-dataset";

export function VoiceHistory({ listening, onReplay }: {
  listening: boolean;
  onReplay: (event: HistoryEntry, correction: string) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<HistoryEntry[]>([]);
  const [next, setNext] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");
  const [changed, setChanged] = useState(false);
  const [datasetAvailable, setDatasetAvailable] = useState(false);
  const [datasetEnabled, setDatasetEnabled] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async (cursor = 0) => {
    const request = ++generation.current;
    setBusy(true);
    try {
      const page = await historyRequest("GET", undefined, cursor);
      if (request !== generation.current) return;
      setEvents(prev => cursor ? [...prev, ...page.events] : page.events);
      setNext(page.next);
      setChanged(false);
      setMessage("");
    } catch { setMessage("Gagal memuat riwayat. Coba lagi."); }
    finally { if (request === generation.current) setBusy(false); }
  }, []);
  useEffect(() => {
    setEnabled(historyEnabled());
    const changed = () => setChanged(true);
    const error = () => setMessage("Sebagian riwayat gagal disimpan. Pencatatan tetap berjalan.");
    window.addEventListener("voice-history-change", changed);
    window.addEventListener("voice-history-error", error);
    return () => {
      window.removeEventListener("voice-history-change", changed);
      window.removeEventListener("voice-history-error", error);
    };
  }, []);
  useEffect(() => { if (enabled && open) void load(); }, [enabled, open, load]);
  useEffect(() => {
    if (!open || API_MODE === "mock") return;
    setDatasetEnabled(audioDatasetEnabled());
    const controller = new AbortController();
    fetch("/api/v1/transcribe", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) return;
        const body = await res.json();
        if (controller.signal.aborted) return;
        setDatasetAvailable(body.audioDatasetAvailable === true);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [open]);
  if (API_MODE === "mock") return null;

  async function save(entry: HistoryEntry, replay: boolean) {
    setBusy(true);
    try {
      const { correction } = await historyRequest("PATCH", { id: entry.id, correction: draft.trim() });
      if (!correction) throw new Error();
      setEvents(rows => rows.map(row => row.id === entry.id ? { ...row, correction } : row));
      setEditing("");
      setMessage("Koreksi tersimpan. Teks asli tetap tersedia.");
      if (replay) onReplay(entry, correction);
    } catch { setMessage("Koreksi belum tersimpan. Coba lagi."); }
    finally { setBusy(false); }
  }

  return <section className="card stack">
    <div className="row between">
      <button type="button" className="btn btn-ghost compact-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        Riwayat suara {open ? "▴" : "▾"}
      </button>
      <span className="small muted">{enabled ? "Aktif · 7 hari" : "Nonaktif"}</span>
    </div>
    {message && <div className="small" role="status">{message}</div>}
    {open && <>
      <div className="small muted">Simpan teks, termasuk ucapan yang diabaikan, selama 7 hari di server tanpa audio. Riwayat bisa dibuka oleh siapa pun yang memakai browser ini. Pastikan orang yang direkam setuju.</div>
      <label className="row small">
        <input type="checkbox" checked={enabled} disabled={busy || listening} onChange={e => {
          try {
            enableHistory(e.target.checked);
            setEnabled(e.target.checked);
            setEditing(""); setEvents([]); setMessage("");
          } catch { setMessage("Browser tidak dapat menyimpan pengaturan riwayat."); }
        }} />
        Simpan riwayat suara {listening && "(matikan mikrofon dulu)"}
      </label>
      {(datasetAvailable || datasetEnabled) && <>
        <label className="row small">
          <input type="checkbox" checked={datasetEnabled} disabled={listening || (!datasetAvailable && !datasetEnabled)}
            onChange={e => {
              try {
                enableAudioDataset(e.target.checked);
                setDatasetEnabled(e.target.checked);
              } catch { setMessage("Browser tidak dapat menyimpan pilihan dataset."); }
            }} />
          Kontribusikan rekaman untuk dataset STT
        </label>
        <div className="small muted">Klip suara dari perangkat ini dan teks perkiraan disimpan di arsip privat untuk menyiapkan data pelatihan. Aktifkan hanya jika semua orang yang direkam setuju. Menonaktifkan opsi ini menghentikan pengiriman klip baru.</div>
      </>}
      {enabled && <>
        <button className="btn btn-ghost compact-btn" disabled={busy} onClick={() => void load()}>
          {busy ? "Memuat…" : changed ? "Lihat hasil baru" : "Segarkan"}
        </button>
        {!busy && !events.length && <div className="small muted">Belum ada ucapan tersimpan.</div>}
        {events.map(entry => {
          const text = entry.raw || entry.transcript;
          const replay = entry.status === "filtered" || (entry.stage === "batch" && ["ignored", "failed"].includes(entry.status));
          return <article className="stack" style={{ borderTop: "1px solid var(--line)", paddingTop: 12, overflowWrap: "anywhere" }} key={entry.id}>
            <div className="small muted">{new Date(entry.createdAt).toLocaleString("id-ID")} · {entry.provider === "VAD" ? "Sesi" : entry.stage === "stt" ? "Klip" : "Pesanan"} · {outcomes[entry.status]}</div>
            <strong>{text || "Tidak ada teks"}</strong>
            {entry.raw && entry.transcript && entry.raw !== entry.transcript && <div>Setelah filter · {entry.transcript}</div>}
            {entry.summary && <div>{entry.summary}</div>}
            {entry.interpretation && <div className="small">Hasil awal · {entry.interpretation}</div>}
            <div className="small muted">{[entry.reason, entry.provider, entry.vad, entry.durationMs && `Audio ${entry.durationMs} ms`, entry.latencyMs && `Proses ${entry.latencyMs} ms`].filter(Boolean).join(" · ")}</div>
            {entry.correction && <div>Koreksi · {entry.correction}</div>}
            {editing === entry.id ? <>
              <textarea aria-label="Ucapan yang benar" value={draft} maxLength={1500} onChange={e => setDraft(e.target.value)} />
              <button className="btn btn-primary" disabled={busy || !draft.trim()} onClick={() => void save(entry, false)}>Simpan teks saja</button>
              {replay && <button className="btn btn-ghost" disabled={busy || !draft.trim() || listening} onClick={() => void save(entry, true)}>Simpan &amp; proses untuk ditinjau</button>}
              <button className="btn btn-ghost compact-btn" disabled={busy} onClick={() => setEditing("")}>Batal</button>
            </> : text && <button className="btn btn-ghost compact-btn" onClick={() => {
              setDraft(entry.correction || text); setEditing(entry.id);
            }}>Periksa teks</button>}
          </article>;
        })}
        {next && <button className="btn btn-ghost" disabled={busy} onClick={() => void load(next)}>Lebih lama</button>}
      </>}
      <button className="btn btn-ghost compact-btn" disabled={busy || listening} onClick={async () => {
        if (!window.confirm("Matikan dan hapus riwayat browser ini? Transaksi tetap tersimpan.")) return;
        setBusy(true);
        try {
          await clearHistory();
          setEvents([]); setEditing(""); setMessage("Riwayat dihapus.");
        } catch { setMessage("Gagal menghapus riwayat. Coba lagi."); }
        finally { setEnabled(historyEnabled()); setBusy(false); }
      }}>Matikan &amp; hapus riwayat</button>
    </>}
  </section>;
}
