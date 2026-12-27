"use client";

export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="adm-card adm-error-card" role="alert">
      <h1>Halaman gagal dimuat</h1>
      <p className="sub">Terjadi gangguan saat mengambil data. Coba muat ulang halaman ini.</p>
      <button type="button" onClick={reset}>Coba lagi</button>
    </div>
  );
}
