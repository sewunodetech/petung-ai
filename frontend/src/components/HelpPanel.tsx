"use client";

import { useCallback, useEffect, useState } from "react";

type SupportMessage = { id: number; sender: "user" | "admin"; body: string; createdAt: string };
type Ticket = { id: string; subject: string; status: "new" | "in_progress" | "done"; createdAt: string; updatedAt: string; messages: SupportMessage[] };

const fmtDate = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Belum ada";
const SUPPORT_LABEL: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

export function HelpPanel() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportMsg, setSupportMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadSupport = useCallback(async () => {
    const list = await request<Ticket[]>("/api/v1/support");
    setTickets(list);
  }, []);

  useEffect(() => {
    void loadSupport().catch((err) => setSupportMsg({ kind: "err", text: (err as Error).message }));
  }, [loadSupport]);

  const sendSupport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (message.trim().length < 5) { setSupportMsg({ kind: "err", text: "Tulis kendala atau pertanyaan minimal 5 karakter." }); return; }
    setSupportBusy(true); setSupportMsg(null);
    try {
      await request("/api/v1/support", { method: "POST", body: JSON.stringify({ subject, message }) });
      setSubject(""); setMessage("");
      setSupportMsg({ kind: "ok", text: "Laporan terkirim. Balasan admin akan muncul di daftar laporan di bawah." });
      await loadSupport();
    } catch (err) {
      setSupportMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setSupportBusy(false);
    }
  };

  return (
    <section className="card stack help-panel" id="bantuan">
      <div>
        <div className="section-title">Bantuan</div>
        <p className="small muted">Kirim kendala atau pertanyaan ke admin. Balasan dan status laporan muncul di bawah.</p>
      </div>
      <form className="stack help-form" onSubmit={sendSupport}>
        <label className="access-field-label" htmlFor="support-subject">Judul (opsional)</label>
        <input id="support-subject" className="field" placeholder="mis. QRIS tidak tercatat" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} disabled={supportBusy} />
        <label className="access-field-label" htmlFor="support-message">Kendala atau pertanyaan</label>
        <textarea id="support-message" className="field access-textarea" placeholder="Tulis kendala atau pertanyaan Anda…" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} disabled={supportBusy} />
        <button className="btn btn-soft" type="submit" disabled={supportBusy}>{supportBusy ? "Mengirim…" : "Kirim laporan"}</button>
        {supportMsg && <p className={supportMsg.kind === "ok" ? "access-msg ok" : "access-msg err"} role={supportMsg.kind === "err" ? "alert" : "status"}>{supportMsg.text}</p>}
      </form>
      {tickets.length > 0 && (
        <div className="access-tickets">
          {tickets.map((ticket) => (
            <div key={ticket.id} className="access-ticket">
              <div className="row between" style={{ gap: 8 }}>
                <b className="small">{ticket.subject || "Laporan"}</b>
                <span className={`access-pill ${ticket.status === "done" ? "ok" : ticket.status === "new" ? "warn" : ""}`}>{SUPPORT_LABEL[ticket.status]}</span>
              </div>
              <div className="small muted" style={{ marginTop: 2 }}>Dilaporkan {fmtDate(ticket.createdAt)}</div>
              {ticket.messages.length > 0 && (
                <div className="access-thread">
                  {ticket.messages.map((m) => (
                    <div key={`${ticket.id}-${m.id}`} className={m.sender === "admin" ? "access-bubble admin" : "access-bubble"}>
                      <span className="small muted">{m.sender === "admin" ? "Admin" : "Anda"} · {fmtDate(m.createdAt)}</span>
                      <div className="small" style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
