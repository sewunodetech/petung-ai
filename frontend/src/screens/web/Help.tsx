import Link from "next/link";
import { appUrl, landingUrl } from "@/lib/hosts";

const FAQ: { id: string; q: string; a: React.ReactNode }[] = [
  { id: "mulai", q: "Bagaimana cara mulai mencatat penjualan?", a: <>Buka <a href={appUrl("/kasir")}>aplikasi kasir</a> di HP, ketuk menu atau tekan tombol mikrofon lalu ucapkan pesanan (mis. “dua nasi rendang, es teh satu, bayar QRIS”). Transaksi langsung muncul di dashboard ini.</> },
  { id: "data-contoh", q: "Kenapa dashboard menampilkan “Data contoh”?", a: <>Selama penjualan nyata kurang dari 30 nota dalam 120 hari terakhir, dashboard memakai data simulasi warung nasi padang supaya grafik tetap terbaca. Data contoh tidak tersimpan dan tidak bisa diubah. Begitu data asli cukup, dashboard otomatis beralih.</> },
  { id: "menunggu", q: "Apa arti status “Menunggu” dan lonceng notifikasi?", a: <>Catatan suara dari Mode Pemilik perlu dicek sebelum dihitung ke laporan. Klik lonceng atau buka <Link href="/transaksi?status=pending">Transaksi → Menunggu</Link>, lalu pilih Konfirmasi atau Buang.</> },
  { id: "menu", q: "Apakah perubahan menu di dashboard ikut ke kasir?", a: <>Ya. <Link href="/menu">Menu</Link> disimpan di database yang sama. Kasir mengambil menu terbaru saat dibuka (cache maksimal 30 detik). Menu yang diarsipkan hilang dari kasir tapi transaksi lamanya tetap utuh.</> },
  { id: "profil", q: "Di mana mengubah nama toko dan jam buka?", a: <>Di <Link href="/pengaturan">Pengaturan</Link>. Profil disimpan di server sehingga aplikasi dan dashboard selalu sama.</> },
  { id: "laba", q: "Bagaimana laba bersih dihitung?", a: <>Laba = omzet penjualan − belanja modal − operasional − makan karyawan. Catatan berstatus Menunggu atau Dibuang tidak dihitung. Lihat rinciannya di <Link href="/ringkasan">Ringkasan</Link>.</> },
  { id: "qris", q: "Kenapa ada penjualan “Tidak dicatat” cara bayarnya?", a: <>Bila cara bayar tidak disebut saat mencatat, transaksi masuk kategori lainnya. Sebut “tunai” atau “QRIS” saat mencatat agar grafik Cara Bayar akurat.</> },
  { id: "nota", q: "Bagaimana mencatat belanja dari nota pasar?", a: <>Di aplikasi, buka <a href={appUrl("/struk")}>Foto Struk</a>, foto notanya, periksa hasil bacaan, lalu simpan sebagai belanja modal.</> },
];

export default function Help() {
  return (
    <>
      <header className="wd-card wd-head"><div><h1>Bantuan</h1><p>Jawaban cepat seputar Sebut AI</p></div></header>
      <section className="wd-card wd-faq" aria-label="Pertanyaan umum">
        {FAQ.map((f) => (
          <details key={f.id} id={f.id}>
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </section>
      <section className="wd-card wd-form">
        <h2>Masih butuh bantuan?</h2>
        <p className="wd-pop-note">Lihat panduan lengkap dan video singkat di halaman utama Sebut.</p>
        <div className="wd-actions"><a className="wd-btn" href={landingUrl("/")}>Buka halaman Sebut</a><a className="wd-btn ghost" href={appUrl("/kasir")}>Buka aplikasi</a></div>
      </section>
    </>
  );
}
