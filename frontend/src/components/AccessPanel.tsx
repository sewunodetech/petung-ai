"use client";

import { useCallback, useEffect, useState } from "react";

type Access = {
  active: boolean; status: "exempt" | "active" | "expired" | "none"; source: string;
  endsAt: string | null; remainingDays: number | null; remainingMs: number | null;
  revokedAt: string | null; revokeReason: string; enforcementEnabled: boolean; exempt: boolean;
};
type VoucherInfo = { used: boolean; code: string; days: number; redeemedAt: string; endsAt: string; status: string; remainingDays: number };
type ReferralItem = { id: string; referredName: string; status: "pending" | "rewarded" | "cancelled"; rewardDays: number; createdAt: string; rewardedAt: string; cancelledAt: string; cancelReason: string };
type Referral = { code: string; path: string; inviteDays: number; rewardDaysDefault: number; items: ReferralItem[]; pendingCount: number; rewardedCount: number };
type Overview = { access: Access; voucher: VoucherInfo; referral: Referral };
type SupportMessage = { id: number; sender: "user" | "admin"; body: string; createdAt: string };
type Ticket = { id: string; subject: string; status: "new" | "in_progress" | "done"; createdAt: string; updatedAt: string; messages: SupportMessage[] };

const fmtDate = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
const SUPPORT_LABEL: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };
const REF_LABEL: Record<string, string> = { pending: "Menunggu transaksi pertama", rewarded: "Hadiah masuk", cancelled: "Dibatalkan" };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

export function AccessPanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [voucherMsg, setVoucherMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportMsg, setSupportMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [origin, setOrigin] = useState("");

  const loadAccess = useCallback(async () => {
    const overview = await request<Overview>("/api/v1/access");
    setData(overview);
    return overview;
  }, []);

  const loadSupport = useCallback(async () => {
    const list = await request<Ticket[]>("/api/v1/support");
    setTickets(list);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void Promise.all([loadAccess(), loadSupport()]).catch((err) => {
      setVoucherMsg({ kind: "err", text: (err as Error).message });
    }).finally(() => setLoading(false));
  }, [loadAccess, loadSupport]);

  const redeem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) { setVoucherMsg({ kind: "err", text: "Masukkan kode voucher terlebih dahulu." }); return; }
    setVoucherBusy(true); setVoucherMsg(null);
    try {
      const result = await request<{ message: string }>("/api/v1/vouchers/redeem", { method: "POST", body: JSON.stringify({ code }) });
      setVoucherMsg({ kind: "ok", text: result.message });
      setCode("");
      await loadAccess();
    } catch (err) {
      setVoucherMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setVoucherBusy(false);
    }
  };

  const copyLink = async () => {
    if (!data) return;
    const link = `${origin}${data.referral.path}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const sendSupport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (message.trim().length < 5) { setSupportMsg({ kind: "err", text: "Tulis kendala minimal 5 karakter." }); return; }
    setSupportBusy(true); setSupportMsg(null);
    try {
      await request("/api/v1/support", { method: "POST", body: JSON.stringify({ subject, message }) });
      setSubject(""); setMessage("");
      setSupportMsg({ kind: "ok", text: "Kendala terkirim. Admin akan membalas di daftar tiket di bawah." });
      await loadSupport();
    } catch (err) {
      setSupportMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setSupportBusy(false);
    }
  };

  if (loading) return <section className="card stack"><div className="section-title">Akses & Voucher</div><div className="skeleton" aria-label="Memuat akses" /></section>;

  const access = data?.access;
  const accessTone = !access ? "muted" : access.status === "exempt" || access.status === "active" ? "ok" : access.status === "expired" ? "warn" : "muted";
  const accessTitle = !access ? "–"
    : access.status === "exempt" ? "Akun lama · akses tidak dikunci"
      : access.status === "active" ? `Aktif · sisa ${access.remainingDays ?? 0} hari`
        : access.status === "expired" ? "Masa gratis habis" : "Belum ada akses gratis";
  const link = data ? `${origin}${data.referral.path}` : "";

  return (
    <section className="card stack access-panel">
      <div>
        <div className="section-title">Akses & Voucher</div>
        <p className="small muted">Pakai kode voucher atau ajak usaha lain untuk mendapat hari gratis tambahan.</p>
      </div>

      <div className={`access-status ${accessTone}`}>
        <div className="row between" style={{ gap: 8 }}>
          <b>{accessTitle}</b>
          {access?.active && access.endsAt && <span className="small muted">Habis {fmtDate(access.endsAt)}</span>}
        </div>
        {access?.status === "exempt" && <p className="small" style={{ margin: "6px 0 0" }}>Akun Anda sudah ada sebelum program gratis ini, jadi akses tidak dikunci.</p>}
        {access?.status === "expired" && (
          <p className="small" style={{ margin: "6px 0 0" }}>
            Data toko dan riwayat tetap bisa dibuka. {access.enforcementEnabled ? "Mencatat pakai suara dikunci sampai akses diperpanjang." : "Mencatat pakai suara belum dibatasi."}
          </p>
        )}
        {access?.status === "none" && <p className="small" style={{ margin: "6px 0 0" }}>Masukkan kode di bawah untuk mendapatkan akses gratis.</p>}
        {access?.revokeReason && !access.active && <p className="small" style={{ margin: "6px 0 0" }}>Akses dicabut admin: {access.revokeReason}</p>}
      </div>

      {data?.voucher.used && (
        <div className="access-box">
          <div className="row between" style={{ gap: 8 }}>
            <b>Voucher {data.voucher.code}</b>
            <span className="access-pill ok">Dipakai</span>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>{data.voucher.days} hari · dipakai {fmtDate(data.voucher.redeemedAt)} · berakhir {fmtDate(data.voucher.endsAt)}</div>
        </div>
      )}

      <form className="stack" onSubmit={redeem}>
        <label className="field-label" htmlFor="voucher-code">Punya kode voucher?</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="voucher-code" className="field" style={{ flex: 1, minWidth: 0, textTransform: "uppercase" }} placeholder="Contoh: KODE7HARI" value={code} onChange={(e) => setCode(e.target.value)} maxLength={64} autoCapitalize="characters" autoComplete="off" disabled={voucherBusy} />
          <button className="btn btn-primary" type="submit" disabled={voucherBusy}>{voucherBusy ? "Memeriksa…" : "Pakai"}</button>
        </div>
        {voucherMsg && <p className={voucherMsg.kind === "ok" ? "access-msg ok" : "access-msg err"} role={voucherMsg.kind === "err" ? "alert" : "status"}>{voucherMsg.text}</p>}
      </form>

      {data && (
        <div className="access-box">
          <div className="row between" style={{ gap: 8 }}>
            <b>Ajak usaha lain</b>
            <span className="access-pill">Kode: {data.referral.code}</span>
          </div>
          <p className="small muted" style={{ margin: "6px 0 8px" }}>
            Usaha baru yang daftar lewat link Anda dapat {data.referral.inviteDays} hari gratis (tidak bisa digabung dengan kode voucher). Anda dapat {data.referral.rewardDaysDefault} hari setelah usaha itu mencatat transaksi pertama.
          </p>
          <div className="row" style={{ gap: 8 }}>
            <input className="field" readOnly value={link} aria-label="Link ajakan" onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0, fontSize: 12 }} />
            <button className="btn btn-soft" type="button" onClick={() => void copyLink()}>{copied ? "Tersalin" : "Salin"}</button>
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>{data.referral.pendingCount} menunggu transaksi pertama · {data.referral.rewardedCount} hadiah masuk</div>
          {data.referral.items.length > 0 && (
            <ul className="access-list">
              {data.referral.items.map((item) => (
                <li key={item.id}>
                  <span>{item.referredName}</span>
                  <span className={`small ${item.status === "rewarded" ? "access-text-ok" : item.status === "cancelled" ? "access-text-err" : "muted"}`}>
                    {REF_LABEL[item.status]}{item.status === "rewarded" && item.rewardDays ? ` (+${item.rewardDays} hari)` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="access-box support-box">
        <b>Kendala / support</b>
        <p className="small muted" style={{ margin: "6px 0 8px" }}>Kirim kendala ke admin. Balasan dan status tiket muncul di bawah.</p>
        <form className="stack" onSubmit={sendSupport}>
          <input className="field" placeholder="Subjek (opsional)" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} disabled={supportBusy} aria-label="Subjek kendala" />
          <textarea className="field access-textarea" placeholder="Ceritakan kendala yang Anda alami…" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} disabled={supportBusy} aria-label="Pesan kendala" />
          <button className="btn btn-soft" type="submit" disabled={supportBusy}>{supportBusy ? "Mengirim…" : "Kirim kendala"}</button>
          {supportMsg && <p className={supportMsg.kind === "ok" ? "access-msg ok" : "access-msg err"} role={supportMsg.kind === "err" ? "alert" : "status"}>{supportMsg.text}</p>}
        </form>
        {tickets.length > 0 && (
          <div className="access-tickets">
            {tickets.map((ticket) => (
              <div key={ticket.id} className="access-ticket">
                <div className="row between" style={{ gap: 8 }}>
                  <b className="small">{ticket.subject || "Kendala"}</b>
                  <span className={`access-pill ${ticket.status === "done" ? "ok" : ticket.status === "new" ? "warn" : ""}`}>{SUPPORT_LABEL[ticket.status]}</span>
                </div>
                <div className="small muted" style={{ marginTop: 2 }}>Dikirim {fmtDate(ticket.createdAt)}</div>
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
      </div>
    </section>
  );
}
