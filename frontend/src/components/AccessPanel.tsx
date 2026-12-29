"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { refreshAccessSnapshot } from "@/lib/voucher-gate";

type Access = {
  active: boolean; status: "exempt" | "active" | "expired" | "none"; source: string;
  endsAt: string | null; remainingDays: number | null; remainingMs: number | null;
  revokedAt: string | null; revokeReason: string; enforcementEnabled: boolean; exempt: boolean;
};
type VoucherInfo = { used: boolean; code: string; days: number; redeemedAt: string; endsAt: string; status: string; remainingDays: number };
type ReferralItem = { id: string; referredName: string; status: "pending" | "rewarded" | "cancelled"; rewardDays: number; createdAt: string; rewardedAt: string; cancelledAt: string; cancelReason: string };
type Referral = { code: string; path: string; inviteDays: number; rewardDaysDefault: number; items: ReferralItem[]; pendingCount: number; rewardedCount: number };
type Overview = { access: Access; voucher: VoucherInfo; referral: Referral; paymentsOpen?: boolean; trialVoucher?: { code: string; days: number } | null };

const fmtDate = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Belum ada";
const REF_LABEL: Record<string, string> = { pending: "Menunggu pembelian pertama teman", rewarded: "Hadiah masuk", cancelled: "Dibatalkan" };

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
  const [origin, setOrigin] = useState("");

  const loadAccess = useCallback(async () => {
    const overview = await request<Overview>("/api/v1/access");
    setData(overview);
    return overview;
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void loadAccess().catch((err) => {
      setVoucherMsg({ kind: "err", text: (err as Error).message });
    }).finally(() => setLoading(false));
  }, [loadAccess]);

  const redeem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) { setVoucherMsg({ kind: "err", text: "Masukkan kode voucher terlebih dahulu." }); return; }
    setVoucherBusy(true); setVoucherMsg(null);
    try {
      const result = await request<{ message: string }>("/api/v1/vouchers/redeem", { method: "POST", body: JSON.stringify({ code }) });
      setVoucherMsg({ kind: "ok", text: result.message });
      setCode("");
      await Promise.all([loadAccess(), refreshAccessSnapshot()]);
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

  if (loading) return <section className="card stack"><div className="section-title">Akses & Voucher</div><div className="skeleton" aria-label="Memuat akses" /></section>;

  const access = data?.access;
  const accessTone = !access ? "none" : access.status === "exempt" || access.status === "active" ? "ok" : access.status === "expired" ? "warn" : "none";
  const accessTitle = !access ? "Belum tersedia"
    : access.status === "exempt" ? "Akun lama · akses tidak dikunci"
      : access.status === "active" ? `Aktif · sisa ${access.remainingDays ?? 0} hari`
        : access.status === "expired" ? "Masa gratis habis · sisa 0 hari" : "Belum ada akses gratis";
  const link = data ? `${origin}${data.referral.path}` : "";

  return (
    <section className="card stack access-panel">
      <div>
        <div className="section-title">Akses & Voucher</div>
        <p className="small muted">Pakai kode voucher untuk membuka fitur. Ajak usaha lain; Anda dapat hadiah {data?.referral.rewardDaysDefault ?? 28} hari saat teman yang diajak membeli paket berbayar pertamanya dan pembayarannya diaktifkan admin.</p>
      </div>

      <div className={`access-status ${accessTone}`} role="status">
        <span className="access-status-label">Status akses</span>
        <div className="access-status-top">
          <b>{accessTitle}</b>
          {access?.active && access.endsAt && <span className="access-pill ok">Sampai {fmtDate(access.endsAt)}</span>}
        </div>
        {access?.status === "exempt" && <p className="small access-status-note">Akun Anda sudah ada sebelum program gratis ini, jadi akses tetap terbuka.</p>}
        {access?.status === "expired" && (
          <p className="small access-status-note">Data toko dan riwayat tetap bisa dibuka. Mencatat transaksi baru dikunci sampai akses diperpanjang.</p>
        )}
        {access?.status === "none" && <p className="small access-status-note">Masukkan kode voucher untuk membuka fitur. Sisa hari: 0.</p>}
        {access?.revokeReason && !access.active && <p className="small access-status-note">Akses dicabut admin: {access.revokeReason}</p>}
      </div>

      <div className="access-buy-row">
        {data?.paymentsOpen ? (
          <>
            <Link className={`btn ${access?.status === "active" || access?.status === "exempt" ? "btn-soft" : "btn-primary"} btn-block`} href="/bayar">Beli paket</Link>
            {(access?.status === "none" || access?.status === "expired") && (
              <p className="small muted" style={{ margin: "6px 0 0" }}>Tidak punya kode voucher? Beli paket akses lewat QRIS; aktif setelah dicek admin.</p>
            )}
          </>
        ) : (
          <div className="pay-soon-box" role="note">Paket berbayar segera dibuka</div>
        )}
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

      {access?.status === "none" && data?.trialVoucher && (
        <button type="button" className="voucher-trial-offer" onClick={() => setCode(data.trialVoucher!.code)}>
          <strong>Coba gratis {data.trialVoucher.days} hari dengan kode {data.trialVoucher.code}</strong>
          <span>Ketuk untuk mengisi kode, lalu tekan Pakai kode.</span>
        </button>
      )}

      <form className="stack" onSubmit={redeem} style={{ gap: 8 }}>
        <label className="field-label" htmlFor="voucher-code">Punya kode voucher?</label>
        <div className="access-voucher-row">
          <input id="voucher-code" className="field" placeholder="Tulis kode di sini" value={code} onChange={(e) => setCode(e.target.value)} maxLength={64} autoCapitalize="characters" autoComplete="off" disabled={voucherBusy} />
          <button className="btn btn-primary" type="submit" disabled={voucherBusy}>{voucherBusy ? "Memeriksa…" : "Pakai kode"}</button>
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
            Usaha baru yang daftar lewat link Anda bisa memakai kode voucher untuk uji coba. Anda dapat {data.referral.rewardDaysDefault} hari setelah usaha itu membeli Paket 1 dan pembayarannya diaktifkan admin. Berlaku sekali per teman yang diajak.
          </p>
          <div className="access-link-box">
            <span className="access-link" aria-label="Link ajakan">{link}</span>
            <button className="btn btn-soft compact-btn" type="button" onClick={() => void copyLink()}>{copied ? "Tersalin" : "Salin"}</button>
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>{data.referral.pendingCount} ajakan menunggu pembelian pertama teman · {data.referral.rewardedCount} hadiah masuk</div>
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
    </section>
  );
}
