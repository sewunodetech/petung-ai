"use client";
import { useCallback, useEffect, useState } from "react";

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
  const [replies, setReplies] = useState<Record<string, string>>({});

  const load = useCallback(async (status = filter) => {
    setLoading(true); setError("");
    try {
      const data = await api<{ items: Ticket[] }>(`/api/admin/support${status ? `?status=${encodeURIComponent(status)}` : ""}`);
      setItems(data.items);
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  }, [filter]);

  useEffect(() => { void load(""); }, [load]);

  const sendReply = async (ticketId: string) => {
    const message = (replies[ticketId] ?? "").trim();
    if (message.length < 2) { setError("Balasan wajib diisi."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/support/${encodeURIComponent(ticketId)}/reply`, { method: "POST", body: JSON.stringify({ message }) });
      setReplies((prev) => ({ ...prev, [ticketId]: "" }));
      setNotice("Balasan terkirim.");
      await load(filter);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const changeStatus = async (ticketId: string, status: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/support/${encodeURIComponent(ticketId)}/status`, { method: "POST", body: JSON.stringify({ status }) });
      setNotice(`Status diubah ke ${STATUS_LABEL[status] ?? status}.`);
      await load(filter);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="adm-stack">
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      <div className="adm-tabs">
        {[["", "Semua"], ["new", "Baru"], ["in_progress", "Diproses"], ["done", "Selesai"]].map(([value, label]) => (
          <button key={value} className={filter === value ? "on" : ""} onClick={() => { setFilter(value); void load(value); }}>{label}</button>
        ))}
      </div>
      {loading && <p className="muted">Memuat…</p>}
      {items.map((t) => (
        <section key={t.id} className="adm-card">
          <div className="adm-actions" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <h2 style={{ marginBottom: 4 }}>{t.subject || "Kendala pengguna"} <span className={`adm-badge ${t.status === "new" ? "warn" : t.status === "done" ? "ok" : "info"}`}>{STATUS_LABEL[t.status]}</span></h2>
              <div className="small muted">{t.storeName} · <span className="mono">{t.emailMasked || "–"}</span> · <span className="mono">{t.phoneMasked || "–"}</span> · dibuat {fmt(t.createdAt)}</div>
            </div>
            <div className="adm-actions">
              {(["new", "in_progress", "done"] as const).map((s) => (
                <button key={s} className={`sm ${t.status === s ? "" : "ghost"}`} disabled={busy || t.status === s} onClick={() => void changeStatus(t.id, s)}>{STATUS_LABEL[s]}</button>
              ))}
            </div>
          </div>
          <div className="adm-thread">
            {t.messages.map((m) => (
              <div key={m.id} className={`adm-msg ${m.sender === "admin" ? "admin" : ""}`}>
                <div className="who">{m.sender === "admin" ? "Admin" : "Pengguna"} · {fmt(m.createdAt)}</div>
                <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
              </div>
            ))}
          </div>
          <div className="adm-stack">
            <textarea aria-label={`Balasan untuk ${t.storeName}`} placeholder="Tulis balasan untuk pengguna…" maxLength={2000} value={replies[t.id] ?? ""} onChange={(e) => setReplies((prev) => ({ ...prev, [t.id]: e.target.value }))} />
            <div className="adm-actions"><button disabled={busy} onClick={() => void sendReply(t.id)}>Kirim balasan</button></div>
          </div>
        </section>
      ))}
      {!items.length && !loading && <div className="adm-card muted">Belum ada tiket support.</div>}
    </div>
  );
}
