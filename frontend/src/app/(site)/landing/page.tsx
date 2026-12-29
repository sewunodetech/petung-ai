import type { Metadata } from "next";
import { appUrl } from "@/lib/hosts";
import { getTrialVoucherDays } from "@/lib/server/growth/voucher";
import { getPublicPaymentPromoState } from "@/lib/server/growth/payments";
import { promoRupiah } from "@/lib/payment-promo";
import { BrandLockup } from "@/components/BrandLockup";
import { InstallAppButton } from "@/components/landing/InstallAppButton";
import { VoiceDemoCard } from "@/components/landing/VoiceDemoCard";
import s from "./landing.module.css";

export const metadata: Metadata = {
  title: "Sebut AI · Pembukuan warung cukup diucapkan",
  description:
    "Catat penjualan warung makan dan UMKM cukup dengan suara. Sebut AI menghitung total tunai & QRIS, membaca foto nota belanja pasar, dan merapikan laporan laba harian otomatis.",
  openGraph: {
    title: "Sebut AI · Pembukuan warung cukup diucapkan",
    description:
      "Cukup sebut pesanan saat melayani pembeli. Catatan jualan, foto nota belanja, dan laporan laba warung langsung rapi.",
    url: "https://sebut.id",
    siteName: "Sebut AI",
    locale: "id_ID",
    type: "website",
  },
};

const CONTACT_VIP_HREF =
  "mailto:halo@sebut.id?subject=Konsultasi%20Paket%20Premium%20%2F%20VIP%20Sebut%20AI&body=Halo%20tim%20Sebut%20AI%2C%20saya%20ingin%20berdiskusi%20tentang%20paket%20Premium%20%2F%20VIP%20(multitenant%20%2F%20banyak%20cabang).";

const UMKM_ROW_1 = [
  { name: "Warung Sembako", code: "WS", tone: "dotCoral" as const },
  { name: "Kedai Kopi", code: "KK", tone: "dotAmber" as const },
  { name: "Warteg & Rames", code: "WR", tone: "dotTeal" as const },
  { name: "Warung Padang", code: "WP", tone: "dotCoral" as const },
  { name: "Bakso & Mie Ayam", code: "BM", tone: "dotGreen" as const },
  { name: "Ayam Geprek", code: "AG", tone: "dotAmber" as const },
];

const UMKM_ROW_2 = [
  { name: "Toko Kelontong", code: "TK", tone: "dotBlue" as const },
  { name: "Laundry Kiloan", code: "LK", tone: "dotTeal" as const },
  { name: "Angkringan", code: "AK", tone: "dotAmber" as const },
  { name: "Warung Soto", code: "ST", tone: "dotGreen" as const },
  { name: "Katering Rumahan", code: "KR", tone: "dotCoral" as const },
  { name: "Es & Minuman", code: "EM", tone: "dotBlue" as const },
];

const FAQ = [
  {
    q: "Bagaimana cara pasang Sebut AI di HP tanpa Play Store / App Store?",
    a: "Cukup tekan tombol “Pasang Aplikasi” di halaman ini dari Chrome (Android/Desktop) atau pilih Bagikan → Tambahkan ke Layar Utama di Safari (iPhone). Ikon Sebut langsung muncul di layar utama HP dan berjalan layar penuh seperti aplikasi biasa.",
  },
  {
    q: "Perlu beli mesin kasir atau printer struk?",
    a: "Tidak perlu. Cukup HP Android atau iPhone yang sudah dipakai sehari-hari di warung. Printer struk tidak wajib.",
  },
  {
    q: "Kalau warung ramai dan berisik, suaranya tetap terbaca?",
    a: "Tetap bisa. Sebut menyaring bunyi kendaraan dan obrolan ringan. Jika ada ucapan yang kurang jelas, transaksi ditahan dengan tanda “Perlu dicek” dan tidak langsung masuk hitungan laporan sampai kamu konfirmasi.",
  },
  {
    q: "Usaha saya bukan warung nasi padang. Apakah tetap cocok?",
    a: "Cocok. Kamu bebas mengatur daftar menu atau produk, harga, kategori, dan alias sebutan sendiri di Pengaturan. Tersedia juga template awal untuk warung makan, angkringan, dan kedai kopi.",
  },
  {
    q: "Bagaimana untuk usaha yang punya banyak cabang?",
    a: "Untuk pemilik usaha dengan beberapa cabang (multitenant), tersedia paket Premium / VIP dengan penyesuaian kebutuhan dan harga yang bisa dibicarakan langsung bersama tim kami.",
  },
  {
    q: "Apakah rekaman suara saya disimpan?",
    a: "Tidak. Audio hanya diproses sesaat untuk diubah menjadi teks transaksi lalu dibuang. Data transaksi dan menu tersimpan aman di server Sebut, jadi tidak hilang meski HP diganti.",
  },
];

function CheckMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export const revalidate = 60;

function shotSources(name: string, avif = true) {
  const sizes = "(max-width: 320px) 72vw, 264px";
  const srcSet = (ext: string) => [264, 334, 390].map((w) => `/landing/screens/opt/${name}-${w}.${ext} ${w}w`).join(", ");
  return (
    <>
      {avif && <source type="image/avif" srcSet={srcSet("avif")} sizes={sizes} />}
      <source type="image/webp" srcSet={srcSet("webp")} sizes={sizes} />
    </>
  );
}

export default async function Landing() {
  const mainAppHref = appUrl("/kasir");
  // Trial length and first-payment promo follow database state without a redeploy.
  const [trialDays, promo] = await Promise.all([getTrialVoucherDays(), getPublicPaymentPromoState()]);
  const trialFull = trialDays ? `${trialDays} hari penuh` : "penuh";
  const trialDuring = trialDays ? `selama ${trialDays} hari penuh` : "secara gratis";
  const trialFirst = trialDays ? `Akses penuh ${trialDays} hari pertama` : "Akses penuh tanpa kartu kredit";
  const trialCta = trialDays ? `Mulai ${trialDays} Hari Gratis` : "Mulai Gratis";
  const trialLine = trialDays ? `Mulai ${trialDays} hari gratis penuh.` : "Mulai gratis penuh.";

  return (
    <div id="top" className={s.page}>
      {/* 1. Clean Top Navbar */}
      <header className={s.navWrap}>
        <div className={s.nav}>
          <a href="#top" className={s.brandLink} aria-label="Sebut AI, ke bagian atas">
            <BrandLockup className={s.navBrand} />
          </a>

          <nav className={s.navPillBar} aria-label="Navigasi utama">
            <a href="#top" className={s.navPillActive}>Beranda</a>
            <a href="#fitur">Fitur</a>
            <a href="#usaha">Usaha</a>
            <a href="#keunggulan">Keunggulan</a>
            <a href="#harga">Harga</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className={s.navActions}>
            <a className={s.navOutlineBtn} href={mainAppHref}>
              Buka Aplikasi
            </a>
            <InstallAppButton appHref={mainAppHref} variant="nav" />
          </div>
        </div>
      </header>

      <main>
        {/* 2. Centered Hero + Real Sebut AI Phone Preview + 2 Floating Tilted Cards */}
        <section className={s.heroSection}>
          <span className={s.heroEyebrow}>
            Coba Gratis 7 Hari Penuh · Juara 2 Jogja AI Sprint
          </span>
          <h1 className={s.heroTitle}>
            Catat Jualan Pakai <em className={s.heroAccentWord}>Suara</em>
            <span className={s.heroTitleStrong}>Pembukuan Langsung Rapi</span>
          </h1>
          <p className={s.heroLead}>
            Ucapkan pesanan saat jam ramai atau foto nota belanja pasar. Sebut AI otomatis mencatat transaksi tunai &amp; QRIS hingga laporan laba harian warungmu.
          </p>

          <div className={s.heroActions}>
            <InstallAppButton appHref={mainAppHref} variant="primary" />
            <a className={s.heroSecondaryLink} href={mainAppHref}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="6" y="2" width="12" height="20" rx="2.5" />
                <path d="M12 18h.01" />
              </svg>
              <span>Buka Aplikasi</span>
            </a>
          </div>

          <VoiceDemoCard />
        </section>

        {/* 3. Soft-Grey Rounded Bento: "Semua yang warungmu butuhkan" (3 Crisp White Cards with REAL App Screenshots) */}
        <section id="fitur" className={s.bentoOuter}>
          <div className={s.bentoSurface}>
            <div className={s.bentoHeadRow}>
              <h2>Semua yang warungmu butuhkan</h2>
              <span className={s.bentoHeadRight}>Tampilan asli aplikasi Sebut AI, cukup dari satu HP</span>
            </div>

            <div className={s.threeCardGrid}>
              {/* Card 1: Real Kasir Suara screenshot */}
              <article className={s.bentoCard}>
                <div className={s.bentoCardCopy}>
                  <h3>Kasir Suara</h3>
                  <p>
                    Sebut pesanan seperti biasa: Sebut otomatis memilih menu, menghitung total, dan siap dicatat sebagai tunai atau QRIS.
                  </p>
                </div>

                <div className={s.realShotStage}>
                  <div className={s.realShotFrame}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <picture>
                      {shotSources("kasir")}
                      <img
                        src="/landing/screens/kasir.png"
                        alt="Layar asli Kasir Suara Sebut AI dengan tombol mikrofon dan pesanan otomatis terpilih"
                        width={390}
                        height={844}
                        loading="lazy"
                        decoding="async"
                        className={s.realShotImgTop}
                      />
                    </picture>
                  </div>
                </div>
              </article>

              {/* Card 2: Real Foto Struk Belanja screenshot (alternating visual-top layout) */}
              <article className={`${s.bentoCard} ${s.bentoCardFlip}`}>
                <div className={s.realShotStageTop}>
                  <div className={s.realShotFrameTop}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <picture>
                      {shotSources("struk")}
                      <img
                        src="/landing/screens/struk.png"
                        alt="Layar asli Foto Struk Belanja Sebut AI dengan tombol Kamera, Galeri, dan kategori pengeluaran cepat"
                        width={390}
                        height={844}
                        loading="lazy"
                        decoding="async"
                        className={s.realShotImgTop}
                      />
                    </picture>
                  </div>
                </div>

                <div className={s.bentoCardCopy}>
                  <h3>Foto Struk &amp; Belanja Pasar</h3>
                  <p>
                    Jepret nota belanja pasar atau catat cepat pengeluaran harian. Belanja bahan dan operasional otomatis terpisah rapi.
                  </p>
                </div>
              </article>

              {/* Card 3: Real Laporan Warung screenshot */}
              <article className={s.bentoCard}>
                <div className={s.bentoCardCopy}>
                  <h3>Laporan Laba &amp; Tutup Hari</h3>
                  <p>
                    Pendapatan, belanja modal, operasional, laba bersih, serta pisahan Tunai &amp; QRIS langsung rapi. Bisa kirim ke WhatsApp atau Excel.
                  </p>
                </div>

                <div className={s.realShotStage}>
                  <div className={s.realShotFrame}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <picture>
                      {shotSources("laporan")}
                      <img
                        src="/landing/screens/laporan.png"
                        alt="Layar asli Laporan Warung Sebut AI menampilkan pendapatan, belanja modal, operasional, laba, dan rincian Tunai vs QRIS"
                        width={390}
                        height={844}
                        loading="lazy"
                        decoding="async"
                        className={s.realShotImgReport}
                      />
                    </picture>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 4. Two-Row UMKM Pill Chips + Centered Headline + Black Pill CTA */}
        <section id="usaha" className={s.umkmSection}>
          <div className={s.chipRowsWrap} aria-label="Jenis usaha UMKM yang cocok menggunakan Sebut AI">
            <div className={s.chipRow}>
              {UMKM_ROW_1.map((item) => (
                <span key={item.name} className={s.umkmChip}>
                  <span className={`${s.umkmDot} ${s[item.tone]}`} aria-hidden="true">{item.code}</span>
                  <span>{item.name}</span>
                </span>
              ))}
            </div>
            <div className={`${s.chipRow} ${s.chipRowOffset}`}>
              {UMKM_ROW_2.map((item) => (
                <span key={item.name} className={s.umkmChip}>
                  <span className={`${s.umkmDot} ${s[item.tone]}`} aria-hidden="true">{item.code}</span>
                  <span>{item.name}</span>
                </span>
              ))}
            </div>
          </div>

          <span className={s.umkmEyebrow}>Siap untuk Beragam Usaha Harian</span>
          <h2 className={s.umkmTitle}>
            <span>Cocok untuk</span>
            <span className={s.umkmInlineIcon} aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9l2-5h14l2 5" />
                <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
                <path d="M5 12v8h14v-8" />
              </svg>
            </span>
            <span>Warung &amp; UMKM Indonesia</span>
          </h2>
          <p className={s.umkmLead}>
            Daftar menu, harga, satuan, hingga nama panggilan khas usahamu bisa diatur sendiri di Pengaturan. Mulai dengan template siap pakai dalam lima menit.
          </p>

          <a className={s.cta} href={mainAppHref}>
            Coba Gratis 7 Hari
          </a>
        </section>

        {/* 5. Soft-Grey Bento: "Kenapa Pilih Sebut AI?" (3x2 Grid of 6 Crisp White Cards) */}
        <section id="keunggulan" className={s.bentoOuter}>
          <div className={s.bentoSurface}>
            <div className={s.whyHead}>
              <h2>Kenapa Pilih Sebut AI?</h2>
              <p>
                Sebut AI bukan sekadar aplikasi kasir biasa. Dirancang dari meja kasir warung sungguhan agar tetap cepat saat jam sibuk, rapi saat tutup hari, dan ringan dipakai di HP.
              </p>
            </div>

            <div className={s.sixCardGrid}>
              {/* 1. Pisah Tunai & QRIS */}
              <article className={s.whyCard}>
                <div className={s.whyHub} aria-hidden="true">
                  <span className={`${s.whyHubNode} ${s.hubTL}`}>Tunai</span>
                  <span className={`${s.whyHubNode} ${s.hubTR}`}>QRIS</span>
                  <span className={s.whyHubCenter}>WIB</span>
                  <span className={`${s.whyHubNode} ${s.hubBL}`}>Modal</span>
                  <span className={`${s.whyHubNode} ${s.hubBR}`}>Staf</span>
                </div>
                <div className={s.whyCardCopy}>
                  <h3>Pisah Tunai, QRIS &amp; Biaya</h3>
                  <p>
                    Setiap transaksi otomatis dikelompokkan ke penjualan tunai, QRIS, belanja modal, atau operasional supaya setoran laci selalu klop.
                  </p>
                </div>
              </article>

              {/* 2. Privasi Suara Terjaga */}
              <article className={s.whyCard}>
                <div className={s.whyCardCopy}>
                  <h3>Rekaman Suara Tidak Disimpan</h3>
                  <p>
                    Audio hanya diproses sebentar untuk diubah jadi catatan pesanan lalu dibuang. Privasi obrolan warungmu tetap terjaga.
                  </p>
                </div>
                <div className={s.whyCloudWrap} aria-hidden="true">
                  <svg className={s.whyCloudSvg} viewBox="0 0 240 108" fill="none">
                    <path
                      d="M46 108V76c0-17 14-30 31-30 4-19 21-34 42-34 24 0 43 19 43 43 16 1 29 14 29 31v22H46Z"
                      fill="#f4f6f9"
                      stroke="#dcdfe6"
                      strokeWidth="2"
                    />
                    <circle cx="122" cy="74" r="24" fill="#ffffff" stroke="#e2e5ec" strokeWidth="1.5" />
                    <path d="M122 65a5 5 0 0 1 5 5v3h-10v-3a5 5 0 0 1 5-5Z" stroke="#6c707a" strokeWidth="2" />
                    <rect x="114" y="73" width="16" height="12" rx="3" fill="#6c707a" />
                  </svg>
                </div>
              </article>

              {/* 3. Cepat di Sinyal 4G Biasa */}
              <article className={s.whyCard}>
                <div className={s.whyOrbit} aria-hidden="true">
                  <span className={`${s.orbitTag} ${s.orbTL}`}>4G</span>
                  <span className={`${s.orbitTag} ${s.orbL}`}>KB</span>
                  <div className={s.whyOrbitRing}>
                    <span className={s.whyOrbitCore}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                      </svg>
                    </span>
                  </div>
                  <span className={`${s.orbitTag} ${s.orbR}`}>AI</span>
                  <span className={`${s.orbitTag} ${s.orbBR}`}>✓</span>
                </div>
                <div className={s.whyCardCopy}>
                  <h3>Ringan &amp; Cepat di 4G Biasa</h3>
                  <p>
                    Satu ucapan hanya memakai puluhan kilobyte data. Tetap lancar dipakai di jam makan siang tanpa butuh Wi-Fi khusus.
                  </p>
                </div>
              </article>

              {/* 4. Multi-Device Access (Android, iOS, Web) */}
              <article className={s.whyCard}>
                <div className={s.whyCardCopy}>
                  <h3>Akses Multi-Perangkat</h3>
                  <p>
                    Pasang langsung di HP Android, iPhone, atau buka lewat Web. Kasir dan pemilik melihat data warung yang sama secara real-time.
                  </p>
                </div>
                <div className={s.whyDevicesWrap} aria-label="Mendukung Android, iOS, dan Web">
                  <div className={s.deviceDisc}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="#34A853" aria-hidden="true">
                      <path d="M17.6 9.48l1.43-2.48a.5.5 0 1 0-.86-.5l-1.46 2.53a9.2 9.2 0 0 0-9.42 0L5.83 6.5a.5.5 0 1 0-.86.5L6.4 9.48A8.6 8.6 0 0 0 3 16h18a8.6 8.6 0 0 0-3.4-6.52ZM8.5 13.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm7 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" />
                    </svg>
                    <span className={s.deviceDiscLabel}>Android</span>
                  </div>
                  <div className={s.deviceDisc}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="#141518" aria-hidden="true">
                      <path d="M16.37 12.64c-.02-2.16 1.77-3.21 1.85-3.26-1.01-1.48-2.58-1.68-3.13-1.7-1.32-.14-2.6.79-3.27.79-.68 0-1.72-.77-2.83-.75-1.45.02-2.79.85-3.54 2.15-1.52 2.63-.39 6.52 1.08 8.65.72 1.04 1.58 2.21 2.71 2.17 1.09-.04 1.5-.7 2.82-.7 1.31 0 1.69.7 2.84.68 1.18-.02 1.92-1.06 2.63-2.1.84-1.21 1.18-2.39 1.2-2.45-.03-.01-2.34-.9-2.36-3.48ZM14.22 6.26c.6-.73 1.01-1.74.9-2.76-.87.04-1.93.58-2.55 1.31-.55.64-1.04 1.67-.91 2.66.97.08 1.96-.49 2.56-1.21Z" />
                    </svg>
                    <span className={s.deviceDiscLabel}>iOS</span>
                  </div>
                  <div className={s.deviceDisc}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3.6 9h16.8" />
                      <path d="M3.6 15h16.8" />
                      <path d="M12 3a14 14 0 0 1 0 18" />
                      <path d="M12 3a14 14 0 0 0 0 18" />
                    </svg>
                    <span className={s.deviceDiscLabel}>Web</span>
                  </div>
                </div>
              </article>

              {/* 5. Aman & Tahan Salah Dengar */}
              <article className={s.whyCard}>
                <div className={s.whyAccuracyWrap} aria-hidden="true">
                  <span className={s.whyKeyDisc}>
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  </span>
                  <div className={s.whyCodeRow}>
                    <span className={s.whyCodeCell}>Rp</span>
                    <span className={s.whyCodeCell}>✓</span>
                    <span className={s.whyCodeCell}>Cek</span>
                    <span className={s.whyCodeCell}>1×</span>
                  </div>
                </div>
                <div className={s.whyCardCopy}>
                  <h3>Data Cloud &amp; Anti-Ngawur</h3>
                  <p>
                    Ucapan yang ragu ditahan dengan label “Perlu dicek” agar laporan tidak salah hitung. Data tersimpan di server, aman saat ganti HP.
                  </p>
                </div>
              </article>

              {/* 6. Tutup Hari & Rekap WhatsApp */}
              <article className={s.whyCard}>
                <div className={s.whyCardCopy}>
                  <h3>Tutup Hari &amp; Rekap WhatsApp</h3>
                  <p>
                    Sebelum pulang, cek kecocokan laci uang tunai &amp; QRIS lalu kirim ringkasan omzet dan laba langsung ke WhatsApp pemilik.
                  </p>
                </div>
                <div className={s.whyChatWrap} aria-hidden="true">
                  <div className={s.whyChatCard}>
                    <span className={s.whyChatAvatar}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
                      </svg>
                    </span>
                    <div className={s.whyChatBody}>
                      <strong>Rekap Tutup Hari · 21.05</strong>
                      <span>Laba Rp5,93 jt · Tunai &amp; QRIS klop</span>
                    </div>
                    <span className={s.whyChatOnline} />
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 6. Official 3-Tier Pricing */}
        <section id="harga" className={s.lowerSection}>
          <div className={s.bentoSurface}>
            <div className={s.centerHead}>
              <span className={s.umkmEyebrow} style={{ marginBottom: 0 }}>Harga Jelas &amp; Fleksibel</span>
              <h2>Mulai dari coba gratis {trialFull}</h2>
              <p>Pilih paket sesuai skala usahamu, dari satu warung harian hingga banyak cabang.</p>
            </div>

            <div className={s.pricingThreeGrid}>
              {/* Tier 1: Coba Gratis 7 Hari */}
              <article className={s.planCard}>
                <div>
                  <div className={s.planHead}>
                    <h3>Coba Gratis</h3>
                    <span className={s.planTagMuted}>{trialFull}</span>
                  </div>
                  <p className={`${s.planPrice} ${s.num}`}>Gratis</p>
                  <p className={s.planDesc}>
                    Coba langsung seluruh fitur pencatatan suara, foto nota, dan laporan laba {trialDuring} tanpa kartu kredit.
                  </p>
                  <ul className={s.planList}>
                    <li><CheckMark />{trialFirst}</li>
                    <li><CheckMark />Kasir Suara &amp; Catat Seharian</li>
                    <li><CheckMark />Foto struk belanja &amp; laporan laba</li>
                    <li><CheckMark />Rekap Tutup Hari ke WhatsApp</li>
                  </ul>
                </div>

                <div className={s.planCtaGroup}>
                  <a className={s.ctaLight} href={mainAppHref}>
                    {trialCta}
                  </a>
                </div>
              </article>

              {/* Tier 2: Entry Rp100.000/bulan, or Rp50.000 first month while promo slots remain */}
              <article className={`${s.planCard} ${s.planCardMain}`}>
                <div>
                  <div className={s.planHead}>
                    <h3>Entry</h3>
                    <span className={s.planTag}>Paling populer</span>
                  </div>
                  {promo.active ? (
                    <div className={s.promoPriceBlock}>
                      <div className={s.promoPriceRow}>
                        <span className={`${s.planPriceOld} ${s.num}`}>{promoRupiah(promo.regularPrice)}</span>
                        <span className={`${s.planPrice} ${s.num}`}>{promoRupiah(promo.price)}<small>/bulan</small></span>
                      </div>
                      <span className={s.promoLabel}>{promo.label}</span>
                      <p className={s.promoNote}>{promo.note}</p>
                      <p className={s.promoSlots}>Sisa {promo.remaining} dari {promo.quota} slot</p>
                    </div>
                  ) : (
                    <p className={`${s.planPrice} ${s.num}`}>
                      {promoRupiah(promo.regularPrice)}<small>/bulan</small>
                    </p>
                  )}
                  <p className={s.planDesc}>
                    Pas untuk satu warung atau outlet aktif yang ingin pencatatan harian dan laporan laba selalu rapi setiap hari.
                  </p>
                  <ul className={s.planList}>
                    <li><CheckMark />1 outlet, multi-HP kasir &amp; pemilik</li>
                    <li><CheckMark />Semua fitur suara &amp; foto struk belanja</li>
                    <li><CheckMark />Laporan harian, mingguan, &amp; ekspor Excel</li>
                    <li><CheckMark />Data tersimpan aman di server Sebut</li>
                  </ul>
                </div>

                <div className={s.planCtaGroup}>
                  <InstallAppButton appHref={mainAppHref} variant="primary" label="Pasang Aplikasi" />
                  <a className={s.planSubLink} href={mainAppHref}>
                    Atau buka langsung aplikasinya
                  </a>
                </div>
              </article>

              {/* Tier 3: Premium / VIP (Multitenant / banyak cabang) */}
              <article className={s.planCard}>
                <div>
                  <div className={s.planHead}>
                    <h3>Premium / VIP</h3>
                    <span className={s.planTagTeal}>Multitenant</span>
                  </div>
                  <p className={s.planPriceCustom}>Harga bisa dibicarakan</p>
                  <p className={s.planDesc}>
                    Khusus usaha dengan banyak cabang (multitenant) yang butuh kontrol terpusat dan dukungan pendampingan khusus.
                  </p>
                  <ul className={s.planList}>
                    <li><CheckMark />Banyak cabang dalam satu akun pemilik</li>
                    <li><CheckMark />Kelola menu &amp; pantau omzet lintas outlet</li>
                    <li><CheckMark />Penyesuaian alur &amp; laporan sesuai kebutuhan</li>
                    <li><CheckMark />Onboarding &amp; dukungan prioritas tim Sebut</li>
                  </ul>
                </div>

                <div className={s.planCtaGroup}>
                  <a className={s.ctaOutline} href={CONTACT_VIP_HREF}>
                    Hubungi Kami
                  </a>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 7. FAQ */}
        <section id="faq" className={s.lowerSection}>
          <div className={s.centerHead}>
            <span className={s.umkmEyebrow} style={{ marginBottom: 0 }}>Pertanyaan Umum</span>
            <h2>Hal yang sering ditanyakan pemilik warung</h2>
          </div>

          <div className={s.faqList}>
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* 8. Final Soft-Grey CTA Banner */}
        <section className={s.finalWrap}>
          <div className={s.finalBanner}>
            <h2>Besok jam makan siang, coba catat cukup pakai suara.</h2>
            <p>
              {trialLine} Pasang langsung ke layar utama HP atau buka lewat browser. Lima menit langsung siap dipakai.
            </p>
            <div className={s.finalActions}>
              <InstallAppButton appHref={mainAppHref} variant="primary" />
              <a className={s.ctaLight} href={mainAppHref}>
                Buka aplikasinya →
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={s.footerInner}>
          <div className={s.footerBrandCol}>
            <BrandLockup className={s.footerBrand} />
            <p className={s.footerNote}>
              © 2026 Sebut AI · Pembukuan suara untuk warung makan &amp; UMKM Indonesia
            </p>
          </div>
          <div className={s.footerLinks}>
            <a href="#fitur">Fitur</a>
            <a href="#usaha">Usaha</a>
            <a href="#keunggulan">Keunggulan</a>
            <a href="#harga">Harga</a>
            <a href="#faq">FAQ</a>
            <a href={mainAppHref}>Aplikasi Sebut AI</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
