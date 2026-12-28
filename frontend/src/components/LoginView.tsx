"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchAuthMe, type AuthState } from "@/lib/auth";
import { BrandLockup } from "@/components/BrandLockup";

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: "Login Google dibatalkan. Silakan coba lagi.",
  not_allowed: "Akun Google ini belum diizinkan masuk. Coba akun lain.",
  not_configured: "Login Google belum dikonfigurasi di server. Isi GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET di environment.",
  unauthorized_email: "Email Google ini belum diizinkan mengakses warung ini.",
  unverified_email: "Akun Google harus memiliki email terverifikasi.",
  expired_state: "Sesi login kedaluwarsa. Silakan coba masuk lagi.",
  invalid_state: "Validasi keamanan login gagal. Silakan coba lagi.",
  token_exchange_failed: "Gagal menghubungi Google. Periksa Redirect URI dan kredensial OAuth.",
  userinfo_failed: "Gagal membaca profil akun Google. Silakan coba lagi.",
};

export function LoginView({ nextPath, errorCode }: { nextPath: string; errorCode: string }) {
  const [auth, setAuth] = useState<AuthState | null>(null);

  useEffect(() => {
    void fetchAuthMe().then(setAuth);
  }, []);

  const href = nextPath && nextPath !== "/"
    ? `/api/auth/google?next=${encodeURIComponent(nextPath)}`
    : "/api/auth/google";

  const errorMessage = errorCode ? (ERROR_MESSAGES[errorCode] ?? "Gagal masuk dengan Google. Silakan coba lagi.") : "";

  return (
    <main style={{
      minHeight: "100dvh",
      display: "grid",
      placeItems: "center",
      padding: "24px 16px",
      background: "var(--bg, #f7f6f3)",
    }}>
      <section className="card stack" style={{
        width: "100%",
        maxWidth: 400,
        padding: 28,
        gap: 18,
        textAlign: "center",
      }}>
        <div style={{ display: "grid", justifyItems: "center", gap: 10 }}>
          <BrandLockup style={{ fontSize: 32 }} />
          <h1 style={{ margin: 0, fontSize: 22, lineHeight: 1.25 }}>Masuk ke Sebut AI</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Gunakan akun Google untuk mengakses kasir, catatan suara, dan laporan warungmu.
          </p>
        </div>

        {errorMessage && (
          <div role="alert" style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: "rgba(220, 38, 38, 0.08)",
            border: "1px solid rgba(220, 38, 38, 0.25)",
            color: "var(--red, #b91c1c)",
            fontSize: 13,
            textAlign: "left",
          }}>
            {errorMessage}
          </div>
        )}

        {auth && !auth.authEnabled && (
          <div style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: "rgba(217, 119, 6, 0.08)",
            border: "1px solid rgba(217, 119, 6, 0.25)",
            color: "var(--amber, #92400e)",
            fontSize: 12.5,
            textAlign: "left",
          }}>
            <strong>Mode setup:</strong> <code>GOOGLE_CLIENT_ID</code> &amp; <code>GOOGLE_CLIENT_SECRET</code> belum diisi di server.
          </div>
        )}

        {auth?.authenticated && auth.user ? (
          <div className="stack" style={{ gap: 10 }}>
            <div className="small muted">
              Sudah masuk sebagai <strong>{auth.user.name || auth.user.email}</strong>
            </div>
            <Link className="btn btn-primary btn-block" href={nextPath || "/kasir"}>
              Lanjut ke aplikasi
            </Link>
          </div>
        ) : (
          <a
            href={href}
            className="btn btn-block"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              background: "#fff",
              color: "#1f2937",
              border: "1px solid #d1d5db",
              fontWeight: 600,
              minHeight: 46,
              textDecoration: "none",
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z" />
              <path fill="#FBBC05" d="M5.28 14.3A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.58.38-2.3V6.6H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.4l4-3.1Z" />
              <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.6l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z" />
            </svg>
            <span>Masuk dengan Google</span>
          </a>
        )}

        <div className="small muted">
          <Link href="/landing" style={{ color: "inherit", textDecoration: "underline" }}>
            Kembali ke halaman utama
          </Link>
        </div>
      </section>
    </main>
  );
}
