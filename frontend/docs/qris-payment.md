# Pembayaran QRIS manual + paket berbayar (lokal, belum rilis)

Tanggal: 28 Des 2026. Status: selesai diuji lokal, **belum di-commit/dirilis** (menunggu persetujuan owner lewat screenshot).

## Paket & aturan
- Default `Paket 1`: **Rp100.000** untuk **30 hari** akses per pembelian. Nominal ditentukan server dari konfigurasi; field harga/nominal dari klien diabaikan. Snapshot nama paket, harga, dan hari disimpan di tiap pengajuan.
- Uji coba akun baru tetap **7 hari** lewat voucher `SEBUT7HARI` (data voucher; landing membaca `getTrialVoucherDays()`).
- Hadiah referral: **28 hari** (nilai aktif; admin dapat memilih 14, 28, atau 30 hari di Voucher & Referral, tab Referral) untuk pengajak saat teman yang diajak membeli **Paket 1** dan pembayarannya **diaktifkan admin** di menu Pembayaran. Sekali per teman yang diajak pada pembelian pertamanya; hari ditambahkan ke sisa akses (`applyGrant`). Pembayaran ditolak atau referral dibatalkan tidak memberi hadiah. Voucher redeem tidak lagi memberi hadiah referral. Nilai aktif disimpan di `app_settings.referral_reward_days`; hadiah lama memakai snapshot `reward_days` dan tidak berubah. Paket 1 tetap 30 hari dan SEBUT7HARI tetap 7 hari.
- Semua yang bisa diubah admin tanpa rilis ulang: nama paket, harga, lama akses (hari), isi paket (poin per baris), nomor WhatsApp admin, dan gambar QRIS. Tersimpan di tabel `payment_config` (QRIS kustom sebagai BLOB); default QRIS adalah file asli `public/payments/qris-webkitin.jpg` (sha256 `18b43ff4...6cdb0`, tidak diubah isinya).

## Penyimpanan bukti & biaya
- Bukti bayar disimpan sebagai **BLOB di tabel `payment_submissions` pada database Turso/libSQL yang sudah ada** (`proof_data`, `proof_mime`, `proof_size`, `proof_sha256`).
- **Tidak ada layanan berbayar baru**: tidak memakai Vercel Blob/R2/S3 baru; tidak ada biaya tambahan di luar pemakaian database Turso yang sudah berjalan. Ukuran per bukti maks 5 MB; batas 5 unggahan per 24 jam per akun; hanya satu pengajuan menunggu per akun.
- Bukti hanya bisa dibuka lewat endpoint ber-sesi:
  - Pemilik: `GET /api/v1/payments/:id/proof` (hanya `store_id` milik sesi; tanpa tautan publik).
  - Admin: `GET /api/admin/payments/:id/proof` (cookie admin `super_admin`; analyst 403). Respons `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
- Data bukti tidak ditulis ke log; audit log admin hanya mencatat aksi + ID/kode pembayaran (tanpa nama/email/bukti).
- HEIC dikonversi server-side menjadi JPEG tanpa metadata memakai `heic-convert` (open source, gratis; ditambahkan di dependencies).

## Keamanan & validasi
- Tipe file dideteksi dari magic bytes (JPEG/PNG/WebP/HEIC), bukan ekstensi/MIME klien. File palsu → 415; >5 MB → 413.
- Metadata dihapus: JPEG (APP1 EXIF/XMP, APP13, COM), PNG (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`), WebP (chunk `EXIF`/`XMP `, flag VP8X dibersihkan), HEIC → re-encode JPEG.
- Bukti tidak pernah mengaktifkan akun otomatis; hanya `POST /api/admin/payments/:id/approve` oleh super admin.
- Approval idempoten: update bersyarat `WHERE status='pending'` dalam transaksi + unique index `access_grants_payment_once(kind='payment', source_id)`. Klik ganda / balapan → satu 200, satu 409; hari tidak ditambah dua kali.
- Approval menambah hari ke `max(now, expires_at)` (bukan menimpa), tercatat `reviewed_by` + `reviewed_at`; riwayat admin menampilkan siapa & kapan. Penolakan wajib alasan (3–300 karakter), tidak mengubah akses, pengguna bisa kirim ulang.
- Isolasi akun: query pengguna selalu dari `store_id` sesi; akun B tidak bisa melihat bukti/pengajuan A, dan endpoint admin menolak cookie pelanggan.
- Ringkasan pemasukan admin (`/admin` kartu "Pemasukan QRIS" dan ringkasan di `/admin/payments`) hanya menghitung `payment_submissions` berstatus approved dengan `stores.is_demo=0`; terpisah dari tabel demo lama `payments`.

## Gerbang kesiapan admin (rilis tanpa ADMIN_PASSWORD)
- Paket berbayar hanya terbuka bila admin benar-benar bisa login: `ADMIN_PASSWORD` minimal 12 karakter (dengan `ADMIN_USERNAME` valid, default `admin`) **atau** ada akun aktif (`disabled=0`) di tabel `admin_users`. Dicek server-side oleh `isPaymentAdminReady()` di `src/lib/server/growth/payments.ts`.
- Saat belum siap: tombol `Beli paket` di lembar voucher, halaman `/voucher`, dan Pengaturan diganti teks `Paket berbayar segera dibuka`; halaman `/bayar` menampilkan kartu `Paket berbayar segera dibuka` (header `Paket Berbayar`, tanpa QRIS/unggah/Perpanjang); `POST /api/v1/payments` ditolak `503` dengan pesan `Paket berbayar segera dibuka. Admin belum dapat masuk untuk memeriksa pembayaran.` dan tidak menyimpan pengajuan. `GET /api/v1/access` dan `GET /api/v1/payments` mengembalikan `paymentsOpen: false`.
- Setelah `ADMIN_PASSWORD` diisi di Vercel production dan redeploy (atau akun admin DB aktif), `paymentsOpen` menjadi `true` sendiri tanpa rilis kode baru; tombol/halaman terbuka. Detail langkah owner: `docs/qris-release.md`.
- Test: `tests/payments-gate.test.ts` (tertutup tanpa env/admin, tetap tertutup untuk password <12/username invalid, terbuka dengan env valid atau akun DB aktif, tertutup lagi bila admin dinonaktifkan, submit 503 saat tertutup); uji browser lokal tertutup & terbuka lulus.

## Endpoint
- Pengguna (boleh untuk akun `none`/`expired`, tetap wajib sesi): `GET /api/v1/payments`, `POST /api/v1/payments` (multipart `proof`, `senderName`, `paidAt` opsional), `GET /api/v1/payments/qris`, `GET /api/v1/payments/:id/proof`.
- Admin (cookie admin super_admin): `GET /api/admin/payments`, `PATCH /api/admin/payments/config`, `GET/POST /api/admin/payments/qris`, `POST /api/admin/payments/:id/approve`, `POST /api/admin/payments/:id/reject`, `GET /api/admin/payments/:id/proof`.

## UI
- Tombol `Beli paket` di: bottom sheet voucher (`AccessGate`), halaman masa habis `/voucher`, dan Pengaturan (`AccessPanel`).
- Halaman `/bayar`: ringkasan paket (nama, harga, "Akses 30 hari per pembelian", isi paket), QRIS besar + `Unduh QRIS` + `Buka gambar QRIS` (gaya tombol ghost gelap, bukan link biru bawaan), catatan persis `Nama penerima yang muncul: webkitin, Service`, nominal + `Salin nominal`, unggah bukti dari kamera/galeri (JPG/PNG/WebP/HEIC maks 5 MB), nama pengirim, waktu bayar opsional, `Saya sudah bayar`.
- Status `Menunggu dicek` / `Aktif`: langkah 1 (QRIS) dan 2 (unggah bukti) disembunyikan agar pengguna tidak membayar dua kali. Saat `Aktif` ada tombol `Perpanjang` yang membuka kembali QRIS + unggah bukti untuk menambah hari. Status `Ditolak` menampilkan alasan + form kirim ulang; akun tanpa pengajuan langsung melihat langkah 1 & 2.
- Status: `Menunggu dicek`, `Aktif`, `Ditolak` (alasan + kirim ulang). Tombol `Tanya admin di WhatsApp` memakai pesan persis:
  `Halo admin sebut.id, saya sudah melakukan pembayaran Paket 1 sebesar Rp100.000. Nama usaha: [nama]. Email akun: [email]. Kode pembayaran: [kode]. Mohon dicek dan diaktifkan ya. Terima kasih.`
- Admin `/admin/payments`: menu Pembayaran dengan badge jumlah menunggu; kartu akun/usaha/nominal/waktu/bukti/riwayat; modal bukti; modal konfirmasi Aktifkan (dengan peringatan persis `Pastikan uangnya sudah masuk di aplikasi QRIS, bukan hanya dari gambar bukti.`) & Tolak (alasan); form pengaturan paket & unggah QRIS.

## Bukti uji
- Unit/API: `tests/payments.test.ts`, `tests/referral-payment.test.ts`, `tests/payment-image.test.ts`, `tests/growth.test.ts`, `tests/growth-api.test.ts`, `tests/access-gate.test.ts`, `tests/hosts.test.ts`.
- Total 232 test lulus; lint dan build lulus.
- Screenshot 390 & 1440 tiap langkah pengguna & admin (ditambah `u11-perpanjang`, `u12-heic-besar`): `~/Downloads/mandor/sebut-ai/pembayaran/screenshots/` + `report.json` (`allChecksPass: true`, 49 file PNG).

## Catatan sebelum rilis
- Perubahan QRIS sengaja belum di-commit/dirilis; setelah owner setuju, commit & push ke `main` akan memicu deploy Vercel.
- Vercel Functions membatasi body request 4,5 MB. Klien mengompres gambar >3,5 MB yang bisa didekode browser menjadi JPEG sebelum unggah. Untuk HEIC >3,5 MB yang tidak bisa didekode browser (mis. Chrome/Android), unggahan ditolak di klien dengan pesan jelas: "Foto HEIC terlalu besar untuk dikirim. Pilih tangkapan layar atau JPG (disarankan di bawah 3,5 MB), lalu unggah ulang." Respons 413 platform tanpa JSON juga dipetakan ke pesan yang sama. Di server, HEIC >5 MB mendapat 413 dengan pesan memilih tangkapan layar atau JPG. File 5 MB non-HEIC diuji di server lokal.
MD
echo docs-qris-written