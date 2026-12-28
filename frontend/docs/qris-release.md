# Rilis pembayaran QRIS manual (28 Des 2026)

## Ringkasan
- Membawa fitur Paket 1 QRIS (Rp100.000 / 30 hari), bukti bayar manual, admin Pembayaran, ringkasan pemasukan QRIS, aturan referral baru (hadiah pengajak 28 hari, dapat diatur 14/28/30, saat pembelian pertama teman diaktifkan admin), tiga rapikan UI (tombol `Buka gambar QRIS` tidak biru; langkah QRIS/unggah tersembunyi saat Menunggu dicek/Aktif + tombol `Perpanjang`; peringatan di dialog Aktifkan), penanganan HEIC besar (pesan pilih tangkapan layar/JPG), dan gerbang kesiapan admin (`Paket berbayar segera dibuka` sampai admin bisa login).
- Uji: `npm run lint`, `npm run build`, `npm test` (233 test), Playwright 390/1440 (49 screenshot, `allChecksPass`), uji browser gerbang tertutup/terbuka, uji migrasi pada salinan backup produksi (access_grants 1 baris tetap, 128 transaksi, 5 user, 4 exempt, 1 voucher; `payments_v1` masuk).

## Gerbang admin
- `isPaymentAdminReady()` true bila `ADMIN_PASSWORD` >= 12 karakter (username valid, default `admin`) atau ada `admin_users` aktif (`disabled=0`).
- Kondisi produksi saat rilis: `ADMIN_PASSWORD` belum diisi dan `admin_users` = 0 -> paket tertutup, tombol diganti `Paket berbayar segera dibuka`, `/bayar` terkunci, `POST /api/v1/payments` 503. Tidak ada pengajuan yang bisa masuk sampai owner mengisi kata sandi.

## Langkah owner setelah mengisi ADMIN_PASSWORD
1. Buka Vercel -> project `frontend` -> Settings -> Environment Variables -> Production -> tambahkan `ADMIN_PASSWORD` (minimal 12 karakter, mis. kalimat panjang; boleh tambah `ADMIN_USERNAME`, default `admin`). Simpan sebagai Sensitive/Secret.
2. Redeploy production (Deployments -> deployment terbaru -> Redeploy, atau push commit kosong). Perubahan env baru terbaca setelah deployment baru.
3. Buka `https://app.sebut.id/admin/login`, masuk dengan username admin + kata sandi tadi. Cek menu `Pembayaran` sudah muncul.
4. Cek `https://app.sebut.id/bayar` (login akun pelanggan): halaman Paket 1 Rp100.000 / Akses 30 hari + QRIS muncul otomatis; tombol `Beli paket` muncul di lembar voucher, halaman masa habis, dan Pengaturan.
5. Sebelum menekan Aktifkan, pastikan uang sudah masuk di aplikasi QRIS (bukan hanya gambar bukti); aktifkan menambah 30 hari ke sisa akses dan sekali per pembayaran.

## Backup & rollback
- Backup DB sebelum rilis: `~/Downloads/mandor/sebut-ai/backup/sebut-prod-pre-qris-20261228-025253.sql` (454.704 byte, sha256 `fee82898c7c69315b4622126a22db28ae07d758c23d5fd99b30f389b3e5834ea`, 33 tabel, integrity ok, 128 transaksi/17 menu/5 user/7 sesi). Backup ini juga identik dengan backup pre-B4 karena B4 tidak mengubah DB.
- Backup env production tersimpan di file temp mode 600 (`/private/.../opencode/vercel-prod-backup-b4.env`); tidak ada env production yang diubah untuk rilis QRIS ini.
- Deployment sebelumnya (rollback cepat): `dpl_FJvrunXFBHRdH2THSchm9jcJ7TtA` / `frontend-dq86aloiq-artomilys-projects.vercel.app` (commit `07453e0`).
- Rollback kode: Vercel Deployments -> pilih deployment `dpl_FJvrunXFBHRdH2THSchm9jcJ7TtA` -> Promote to Production (atau `vercel promote`). Tidak perlu mengubah env. Skema `payments_v1` bersifat aditif dan `access_grants` sudah memuat nilai `payment`; kode lama tetap bisa membaca tabel.
- Rollback data penuh hanya bila diperlukan: hentikan traffic, pulihkan `sebut-prod-pre-qris-20261228-025253.sql` ke database production (data setelah backup akan hilang), lalu deploy build sebelumnya dan cocokkan `scripts/legacy-counts.mjs`. Kode rollback tidak menghapus data; bila hanya rollback kode, tabel pembayaran/config boleh tetap ada tanpa dipakai.
- Migrasi `payments_v1` berjalan otomatis saat request pertama setelah deploy (membuat `payment_config` default Paket 1/Rp100.000/30 hari/WA 6285745406075, `payment_submissions`, memperluas CHECK `access_grants` untuk kind `payment`).
