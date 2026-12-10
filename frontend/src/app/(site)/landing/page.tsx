import Link from "next/link";
import { dashboardUrl } from "@/lib/hosts";
import type { Metadata } from "next";
import s from "./landing.module.css";

export const metadata: Metadata = {
  title: "Petung AI · Catat jualan warung cukup dengan suara",
  description: "Sebut pesanan, Petung yang mencatat. Laporan omzet, menu laris, dan jam ramai warungmu langsung jadi.",
};

const STEPS = [
  { n: "1", t: "Bicara", d: "“Nasi rendang dua, es teh dua, bayar QRIS.” Ucapkan seperti biasa ke pembeli. Tidak perlu ketik." },
  { n: "2", t: "Tercatat", d: "Petung mencocokkan ucapan ke menu dan harga warungmu, lalu menyimpan transaksinya. Salah dengar? Ketuk untuk koreksi." },
  { n: "3", t: "Laporan", d: "Omzet, laba, menu terlaris, dan jam ramai langsung terlihat. Rekap harian bisa dikirim ke WhatsApp." },
];

const FEATURES = [
  { t: "Kasir suara", d: "Mic terus mendengar saat jam ramai. Pesanan masuk keranjang sendiri, termasuk cara bayar tunai atau QRIS." },
  { t: "Paham logat warung", d: "“Masi rendang”, “es te”, “ayam pok” tetap dikenali. Setengah porsi juga bisa." },
  { t: "Foto nota belanja", d: "Foto struk pasar atau toko. Barang dan harga terbaca, masuk ke belanja modal." },
  { t: "Tutup hari", d: "Sebelum pulang, cek penjualan hari ini dan kirim rekap ke WhatsApp pemilik." },
  { t: "Analitik", d: "Omzet per hari, minggu, bulan. Bandingkan dengan periode sebelumnya, lihat jam paling ramai." },
  { t: "Jalan di HP", d: "Buka di browser, pasang ke layar utama. Tidak perlu mesin kasir atau laptop." },
];

const FAQ = [
  { q: "Perlu beli alat kasir?", a: "Tidak. Cukup HP Android atau iPhone dengan browser. Printer tidak wajib." },
  { q: "Kalau warung berisik, masih bisa?", a: "Bisa. Petung menyaring suara musik dan kendaraan. Kalau ragu, transaksi ditandai “perlu dicek” dan tidak langsung masuk laporan." },
  { q: "Menu saya beda dengan nasi padang.", a: "Menu dan harga diatur sendiri di Pengaturan. Ada contoh menu untuk warung nasi padang, angkringan, dan warung kopi." },
  { q: "Datanya disimpan di mana?", a: "Di database server Petung, bukan di HP saja, jadi aman kalau HP ganti. Rekaman suara tidak disimpan, hanya teks pesanannya." },
  { q: "Butuh internet terus?", a: "Untuk mengenali suara, ya. Sinyal 4G biasa sudah cukup; satu ucapan hanya beberapa puluh KB." },
  { q: "Bisa dipakai lebih dari satu HP?", a: "Bisa. Kasir dan pemilik membuka Petung di HP masing-masing, laporannya sama." },
];

export default function Landing() {
  return (
    <div className={s.page}>
      <header className={s.nav}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="Petung" width={97} height={32} />
        <nav>
          <a href="#cara">Cara kerja</a>
          <a href="#harga">Harga</a>
          <a href="#faq">FAQ</a>
          <Link className={s.navCta} href="/">Buka aplikasi</Link>
        </nav>
      </header>

      <section className={s.hero}>
        <div>
          <span className={s.badge}>Juara 2 Jogja AI Sprint</span>
          <h1>Ngomong pesanan, <em>pembukuan beres.</em></h1>
          <p className={s.lead}>Petung mencatat jualan warung makan dari suaramu. Tidak ada buku catatan yang lupa diisi saat jam makan siang. Malamnya, omzet dan laba hari ini sudah jelas.</p>
          <div className={s.ctaRow}>
            <Link className={s.cta} href="/">Coba gratis sekarang</Link>
            <a className={s.ghost} href={dashboardUrl("/")}>Lihat contoh laporan</a>
          </div>
          <p className={s.note}>Tanpa daftar, tanpa alat kasir. Cukup HP.</p>
        </div>
        <div className={s.phone} aria-hidden>
          <div className={s.bubble}>“Nasi rendang dua, es teh dua, QRIS”</div>
          <div className={s.receipt}>
            <div><span>2× Nasi Putih</span><b>Rp10.000</b></div>
            <div><span>2× Rendang</span><b>Rp36.000</b></div>
            <div><span>2× Es Teh</span><b>Rp8.000</b></div>
            <div className={s.total}><span>Total · QRIS</span><b>Rp54.000</b></div>
          </div>
          <div className={s.saved}>✓ Tersimpan 12.04</div>
        </div>
      </section>

      <section id="cara" className={s.section}>
        <h2>Cara kerjanya</h2>
        <ol className={s.steps}>
          {STEPS.map((x) => (
            <li key={x.n}><span>{x.n}</span><h3>{x.t}</h3><p>{x.d}</p></li>
          ))}
        </ol>
      </section>

      <section className={s.section}>
        <h2>Yang dikerjakan Petung</h2>
        <div className={s.features}>
          {FEATURES.map((f) => (<div key={f.t}><h3>{f.t}</h3><p>{f.d}</p></div>))}
        </div>
      </section>

      <section className={`${s.section} ${s.preview}`}>
        <div>
          <h2>Laporan yang bisa dibaca sambil jaga warung</h2>
          <ul>
            <li>Omzet hari ini, minggu ini, bulan ini, dan naik-turunnya</li>
            <li>Menu paling laku, jadi tahu lauk mana yang perlu dimasak lebih</li>
            <li>Jam ramai, untuk atur kapan lauk harus sudah siap</li>
            <li>Tunai vs QRIS, supaya setoran cocok</li>
          </ul>
          <a className={s.ghost} href={dashboardUrl("/")}>Buka dashboard contoh →</a>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/landing/dashboard-preview.png" alt="Tampilan dashboard analitik Petung: omzet, transaksi, rata-rata per nota, dan grafik omzet harian" width={1280} height={900} loading="lazy" />
      </section>

      <section className={`${s.section} ${s.case}`}>
        <span className={s.badge}>Studi kasus</span>
        <h2>Diuji di warung nasi padang, Yogyakarta</h2>
        <p>Petung dibangun dari satu kasus nyata: warung nasi padang dengan 19 menu, antre panjang jam 11–13, dan pemilik yang mencatat di buku setelah warung tutup. Yang kami pelajari di sana langsung masuk ke aplikasi:</p>
        <div className={s.caseGrid}>
          <div><b>Bahasa pembeli, bukan bahasa menu</b><p>Orang bilang “nasi pop”, “es te”, “tambah kuah”. Kamus logat dari warung ini yang dipakai untuk mengenali pesanan.</p></div>
          <div><b>Jam ramai tidak boleh lambat</b><p>Mode dengar terus, tanpa tekan tombol tiap pesanan. Pesanan yang ragu ditahan untuk dicek, bukan ditebak.</p></div>
          <div><b>Pemilik mau angka, bukan grafik rumit</b><p>Laporan dimulai dari tiga angka: omzet, laba, dan berapa yang masuk lewat QRIS.</p></div>
        </div>
      </section>

      <section id="harga" className={s.section}>
        <h2>Harga</h2>
        <div className={s.pricing}>
          <div className={s.plan}>
            <h3>Uji coba</h3>
            <p className={s.price}>Gratis</p>
            <p>30 hari pertama, semua fitur. Tidak perlu kartu atau transfer.</p>
          </div>
          <div className={`${s.plan} ${s.planMain}`}>
            <h3>Paket Warung</h3>
            <p className={s.price}>Rp29.000<small>/bulan</small></p>
            <p>Satu warung, HP tidak dibatasi. Kasir suara, foto nota, laporan, rekap WhatsApp.</p>
            <Link className={s.cta} href="/">Mulai uji coba</Link>
          </div>
        </div>
        <details className={s.cost}>
          <summary>Kenapa bisa semurah ini? Rincian biaya per warung</summary>
          <p>Hitungan untuk warung dengan ±45 transaksi per hari (±1.350 per bulan). Kurs Rp18.000 per USD.</p>
          <table>
            <tbody>
              <tr><td>Pengenalan suara (±4 jam audio, Whisper US$0,04/jam)</td><td>≈ Rp2.900</td></tr>
              <tr><td>Membaca pesanan dengan AI (±2 juta token, ±US$0,20)</td><td>≈ Rp3.600</td></tr>
              <tr><td>Foto nota belanja (±26 nota)</td><td>≈ Rp1.000</td></tr>
              <tr><td>Database dan server</td><td>≈ Rp2.500</td></tr>
              <tr className={s.costTotal}><td>Biaya per warung per bulan</td><td>≈ Rp10.000</td></tr>
            </tbody>
          </table>
        </details>
      </section>

      <section id="faq" className={s.section}>
        <h2>Pertanyaan yang sering muncul</h2>
        <div className={s.faq}>
          {FAQ.map((f) => (<details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>))}
        </div>
      </section>

      <section className={s.final}>
        <h2>Besok siang, coba catat lewat suara.</h2>
        <p>Isi nama warung, pilih contoh menu, langsung bisa dipakai. Lima menit.</p>
        <Link className={s.ctaLight} href="/">Mulai pakai Petung</Link>
      </section>

      <footer className={s.footer}>© 2026 Petung AI · Pembukuan suara untuk warung makan</footer>
    </div>
  );
}
