"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandLockup } from "@/components/BrandLockup";

type Overview = {
  access: { status: "exempt" | "active" | "expired" | "none"; active: boolean; remainingDays: number | null; endsAt: string | null };
  voucher: { used: boolean; code: string; days: number; remainingDays: number; status: string };
  paymentsOpen?: boolean;
};

const fmtDate = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
  : "Belum ada";

export default function VoucherPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loadError, setLoadError] = useState("");

  const loadAccess = useCallback(async (): Promise<Overview | null> => {
    const res = await fetch("/api/v1/access", { cache: "no-store" });
    if (res.status === 401) { router.replace("/login?next=%2Fvoucher"); return null; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Gagal memuat status akses.");
    setOverview(data as Overview);
    return data as Overview;
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me", { cache: "no-store" });
        const me = await meRes.json().catch(() => null) as { authenticated?: boolean; authEnabled?: boolean } | null;
        if (cancelled) return;
        if (me?.authEnabled && !me?.authenticated) { router.replace("/login?next=%2Fvoucher"); return; }
        const data = await loadAccess();
        if (cancelled) return;
        if (data && (data.access.status === "active" || data.access.status === "exempt")) { router.replace("/kasir"); return; }
      } catch (err) {
        if (!cancelled) setLoadError((err as Error).message || "Gagal memuat status akses.");
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => { cancelled = true; };
  }, [loadAccess, router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) { setError("Masukkan kode voucher terlebih dahulu."); return; }
    setBusy(true); setError(""); setSuccess("");
    try {
      const res = await fetch("/api/v1/vouchers/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Kode voucher gagal dipakai.");
      setSuccess(data.message || "Kode berhasil dipakai.");
      setCode("");
      await loadAccess();
    } catch (err) {
      setError((err as Error).message || "Kode voucher gagal dipakai.");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login");
  };

  const access = overview?.access;
  const isExpired = access?.status === "expired";
  const isActive = Boolean(access?.active);

  return (
    <main className="voucher-page">
      <section className="card voucher-card">
        <div className="voucher-brand"><BrandLockup style={{ fontSize: 30 }} /></div>

        {checking ? (
          <div className="stack" aria-live="polite">
            <h1>Memeriksa status akses…</h1>
            <p className="muted small" style={{ margin: 0 }}>Sebentar, sedang menyiapkan halaman voucher.</p>
          </div>
        ) : loadError ? (
          <div className="stack">
            <h1>Masukkan kode voucher</h1>
            <p className="access-msg err" role="alert">{loadError}</p>
            <div className="voucher-links">
              <Link href="/settings#bantuan">Bantuan</Link>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => void logout()}>Keluar</button>
            </div>
          </div>
        ) : isActive ? (
          <div className="stack">
            <h1>Kode berhasil dipakai</h1>
            <p className="access-msg ok" role="status">{success || "Akses sudah aktif."}</p>
            <p className="small muted" style={{ margin: 0 }}>
              Akses aktif · sisa {access?.remainingDays ?? 0} hari{access?.endsAt ? ` · sampai ${fmtDate(access.endsAt)}` : ""}.
            </p>
            <Link className="btn btn-primary btn-block" href="/kasir">Buka aplikasi</Link>
            <div className="voucher-links">
              <Link href="/settings#bantuan">Bantuan</Link>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => void logout()}>Keluar</button>
            </div>
          </div>
        ) : (
          <div className="stack">
            <div>
              <h1>Masukkan kode voucher</h1>
              <p className="small muted" style={{ margin: "6px 0 0" }}>
                {isExpired
                  ? "Masa gratis akun ini sudah habis. Riwayat tetap bisa dibuka; mencatat data baru butuh akses aktif."
                  : "Masukkan kode voucher untuk membuka fitur Sebut AI. Satu akun cukup memakai satu kode."}
              </p>
            </div>

            {isExpired && (
              <div className="voucher-expired-note small">
                Masa gratis habis{access?.endsAt ? ` pada ${fmtDate(access.endsAt)}` : ""}. Sisa hari: 0.
                {" "}<Link href="/dashboard">Buka riwayat laporan</Link>
              </div>
            )}

            {success && <p className="access-msg ok" role="status">{success}</p>}
            {error && <p className="access-msg err" role="alert">{error}</p>}

            <form className="stack voucher-form" onSubmit={submit} noValidate>
              <label className="field-label" htmlFor="voucher-code">Kode voucher</label>
              <input
                id="voucher-code"
                className="field voucher-input"
                placeholder="Tulis kode di sini"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={64}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                autoFocus
              />
              <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
                {busy ? "Memeriksa…" : "Pakai kode"}
              </button>
            </form>

            {overview?.paymentsOpen ? (
              <Link className={`btn ${isExpired ? "btn-primary" : "btn-soft"} btn-block`} href="/bayar">Beli paket</Link>
            ) : (
              <div className="pay-soon-box" role="note">Paket berbayar segera dibuka</div>
            )}

            {!isExpired && (
              <p className="small muted" style={{ margin: 0 }}>
                Belum punya kode? Tulis ke Bantuan, atau beli paket lewat QRIS.
              </p>
            )}

            <div className="voucher-links">
              <Link href="/settings#bantuan">Bantuan</Link>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => void logout()}>Keluar</button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
