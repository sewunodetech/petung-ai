"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Msg = { id: number; sender: "user" | "admin"; body: string; createdAt: string };
type Ticket = { id: string; storeId: string; storeName: string; emailMasked: string; phoneMasked: string; subject: string; status: "new" | "in_progress" | "done"; createdAt: string; updatedAt: string; messages: Msg[] };
const STATUS_LABEL: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };
const fmt = (iso: string) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

export function SupportClient() {
  const [filter, setFilter] = useState("");
  const [items, setItems] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [reply, setReply] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (status = filter) => {
    setLoading(true); setError("");
    try {
      const data = await api<{ items: Ticket[] }>(`/api/admin/support${status ? `?status=${encodeURIComponent(status)}` : ""}`);
      setItems(data.items);
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  }, [filter]);

  useEffect(() => { void load(""); }, [load]);

  const selected = items.find((t) => t.id === selectedId) ?? null;

  const selectTicket = (id: string) => {
    setSelectedId(id);
    setReply(""); setError(""); setNotice("");
  };

  useEffect(() => {
    if (selectedId && typeof window !== "undefined" && window.innerWidth <= 960) {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedId]);

  const sendReply = async () => {
    if (!selected) return;
    const message = reply.trim();
    if (message.length < 2) { setError("Balasan wajib diisi."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/support/${encodeURIComponent(selected.id)}/reply`, { method: "POST", body: JSON.stringify({ message }) });
      setReply("");
      setNotice("Balasan terkirim.");
      await load(filter);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const changeStatus = async (status: string) => {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/support/${encodeURIComponent(selected.id)}/status`, { method: "POST", body: JSON.stringify({ status }) });
      setNotice(`Status diubah ke ${STATUS_LABEL[status] ?? status}.`);
      await load(filter);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="adm-stack">
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      <div className="adm-tabs" role="tablist" aria-label="Filter status laporan">
        {[["", "Semua"], ["new", "Baru"], ["in_progress", "Diproses"], ["done", "Selesai"]].map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? "on" : ""} onClick={() => { setFilter(value); setSelectedId(""); void load(value); }}>{label}</button>
        ))}
      </div>
      {loading && !items.length && <p className="muted">Memuat…</p>}
      <div className="adm-support-layout">
        <div className="adm-card adm-ticket-list" aria-label="Daftar laporan">
          {items.map((t) => {
            const last = t.messages[t.messages.length - 1];
            return (
              <button key={t.id} type="button" className={`adm-ticket-item${selectedId === t.id ? " on" : ""}`} onClick={() => selectTicket(t.id)} aria-pressed={selectedId === t.id}>
                <span className="adm-ticket-top">
                  <span className="adm-ticket-title">{t.subject || "Tanpa judul"}</span>
                  <span className={`adm-badge ${t.status === "new" ? "warn" : t.status === "done" ? "ok" : "info"}`}>{STATUS_LABEL[t.status]}</span>
                </span>
                <span className="adm-ticket-meta">{t.storeName} · {fmt(t.updatedAt)}</span>
                {last && <span className="adm-ticket-snippet">{last.sender === "admin" ? "Admin: " : ""}{last.body}</span>}
              </button>
            );
          })}
          {!items.length && !loading && <div className="adm-ticket-empty">Belum ada laporan.</div>}
        </div>
        <div className="adm-card adm-ticket-detail" ref={detailRef}>
          {!selected ? (
            <div className="adm-detail-placeholder">Pilih laporan di daftar untuk melihat detail dan membalas.</div>
          ) : (
            <>
              <div className="adm-detail-head">
                <h2>{selected.subject || "Tanpa judul"}</h2>
                <div className="adm-detail-meta">{selected.storeName} · {selected.emailMasked || "–"} · {selected.phoneMasked || "–"}<br />Dilaporkan {fmt(selected.createdAt)}</div>
              </div>
              <div className="adm-thread">
                {selected.messages.map((m) => (
                  <div key={m.id} className={`adm-msg ${m.sender === "admin" ? "admin" : ""}`}>
                    <div className="who">{m.sender === "admin" ? "Admin" : "Pengguna"} · {fmt(m.createdAt)}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
                  </div>
                ))}
              </div>
              <div className="adm-reply-box">
                <label className="small muted" htmlFor="support-reply">Balasan</label>
                <textarea id="support-reply" placeholder="Tulis balasan untuk pengguna…" maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} />
                <div className="adm-actions"><button type="button" disabled={busy} onClick={() => void sendReply()}>Kirim balasan</button></div>
              </div>
              <div className="adm-status-row">
                <label htmlFor="support-status">Status laporan</label>
                <select id="support-status" className={`adm-status-select ${selected.status}`} value={selected.status} disabled={busy} onChange={(e) => void changeStatus(e.target.value)}>
                  <option value="new">Baru</option>
                  <option value="in_progress">Diproses</option>
                  <option value="done">Selesai</option>
                </select>
                <span className="small muted">Status tersimpan otomatis saat diubah.</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
