# Login terbuka + wajib voucher + batas AI

## 1. Mode login (`LOGIN_ACCESS_MODE`)
- `LOGIN_ACCESS_MODE=open`: semua akun Google dengan email terverifikasi boleh login. `ALLOWED_LOGIN_EMAILS` diabaikan (boleh tetap terisi).
- Kosong / `allowlist` / nilai lain: tetap mode allowlist; allowlist kosong = semua ditolak (tidak pernah dianggap terbuka).
- Berlaku di mulai login (`/api/auth/google`), callback, dan pengecekan sesi yang sudah ada (`getSessionUser`).
- Pesan penolakan allowlist di `/login`: "Akun Google ini belum diizinkan masuk. Coba akun lain."
- Setelah login (tanpa `next`), pengguna langsung masuk ke `/kasir`; akun baru tanpa akses tetap bisa membuka semua halaman aplikasi dengan data kosong miliknya sendiri.

## 2. Gerbang akses & voucher
- Akses selalu ditegakkan di server; env `ACCESS_ENFORCEMENT_ENABLED` tidak bisa mematikannya.
- Status akses: `exempt` (akun sebelum rilis; migrasi `access_grandfather_v1` + `growth_v1`), `active` (voucher/admin), `expired` (riwayat read-only), `none` (wajib voucher).
- `none` (belum aktif): API baca (`GET` menu, transaksi, ringkasan, toko, voice-events) boleh dan mengembalikan data kosong milik akun itu sendiri; API tulis dan AI (`POST/PUT/PATCH/DELETE` menu, transaksi, simpan batch suara, `orders/parse`, `receipts/parse`, `owner/batches/summarize`, transkripsi) tetap 403 ("Masukkan kode voucher terlebih dahulu..."). `/api/v1/access`, redeem voucher, support, profil, auth/logout tetap boleh.
- `expired`: GET riwayat/menu/laporan/profil/support boleh; tulis baru (transaksi, menu, voice/AI, struk) 403 ("Masa gratis sudah habis..."), halaman menampilkan riwayat read-only.
- Halaman `/voucher` tetap ada untuk tautan langsung: satu kolom kode, tombol "Pakai kode", penjelasan, tautan Bantuan, tombol Keluar; tidak menampilkan kode `SEBUT7HARI`.
- Akun `none` tidak dialihkan paksa dari halaman fitur. Saat fitur dipakai (mikrofon, foto struk, simpan transaksi, tambah menu, ekspor CSV/WhatsApp, tutup hari), muncul bottom sheet `Masukkan kode voucher untuk mulai mencatat` dengan satu kolom kode, tombol `Pakai kode`, tautan `Bantuan`, dan `Nanti saja`. Setelah kode benar, aksi yang tadi dicoba dilanjutkan otomatis (mis. izin mikrofon baru diminta setelah kode berhasil, simpan transaksi langsung tersimpan). Selama belum aktif, ada penanda kecil di atas halaman: `Belum aktif, masukkan kode`.
- Kode salah/habis/kedaluwarsa/tidak aktif/sudah dipakai memberi pesan jelas. Percobaan dibatasi 5x per 15 menit per toko (429).
- Sisa hari tampil di Pengaturan (`Aktif · sisa X hari`; `Masa gratis habis · sisa 0 hari`).

## 3. Referral
- Uji coba akun baru tetap memakai voucher `SEBUT7HARI` (data voucher saat ini 7 hari; angka dibaca dari data voucher, bukan hardcode di teks; landing membaca `getTrialVoucherDays()`).
- Tautan referral dicatat saat mendaftar (status `pending`), tanpa hari gratis langsung untuk akun yang diajak.
- Pengajak mendapat hadiah **28 hari** (nilai aktif; dapat diatur admin ke 14, 28, atau 30 hari di Voucher & Referral, tab Referral) saat akun yang diajak membeli **Paket 1** dan pembayarannya **diaktifkan admin** di menu Pembayaran. Berlaku sekali per teman yang diajak pada pembelian pertamanya; pembayaran ditolak atau referral dibatalkan tidak memberi hadiah. Hari hadiah ditambahkan ke sisa akses pengajak (`applyGrant`).
- Memakai voucher tidak lagi memberi hadiah referral (SEBUT7HARI tetap 7 hari untuk akun yang diajak; Paket 1 tetap 30 hari). Pengaturan aktif disimpan di `app_settings.referral_reward_days`; perubahan hanya untuk hadiah baru, hadiah yang sudah diberikan memakai snapshot `reward_days` masing-masing dan tidak berubah.

## 4. Batas pemakaian AI per akun (WIB)
- Tabel `ai_usage` (migrasi `ai_limits_v1`), kunci `(store_id, hari WIB, jenis)`.
- 100 panggilan suara/hari: `/api/v1/transcribe`, `/api/v1/orders/parse`, `/api/v1/owner/batches/summarize`.
- 30 panggilan foto struk/hari: `/api/v1/receipts/parse`.
- Habis: HTTP 429 + `Retry-After` detik sampai tengah malam WIB, pesan "Batas harian suara (100 per akun) sudah habis. Coba lagi besok." / "Batas harian foto struk (30 per akun) sudah habis. Coba lagi besok."

## 5. PWA & service worker
- Manifest: `id: "/"`, `scope: "/"`, `start_url: "/kasir"` (ikon dipasang membuka layar kasir, bukan landing atau halaman voucher). Tautan "Buka aplikasi" di landing/sidebar/bantuan mengarah ke `/kasir`.
- Tanpa sesi, `/kasir` diarahkan ke `/login?next=%2Fkasir`; setelah login pengguna kembali ke `/kasir` di dalam PWA.
- Status akses, profil, dan data diambil dari API akun (server), bukan dari `localStorage` perangkat; instalasi PWA baru dengan akun aktif langsung bisa dipakai tanpa onboarding ulang.
- Service worker `sebut-v7`: hanya menyimpan aset statis publik (`/manifest.webmanifest`, ikon, `/_next/static/*`); navigasi halaman dan `/api/*` selalu langsung ke jaringan dan tidak pernah di-cache. Cache versi lama dihapus saat aktivasi; registrasi memakai `updateViaCache: "none"` dan memanggil `registration.update()`.

## 6. Catatan isolasi data
- Semua data toko memakai `store_id` dari sesi server; parameter `storeId` dari klien diabaikan.
- Tidak ada fitur "kasbon" terpisah di kode ini; catatan "bon" tersimpan di `transactions.note` dan ikut isolasi transaksi.
- Halaman admin tetap memakai login admin terpisah (`ADMIN_PASSWORD` env atau akun DB); tanpa `ADMIN_PASSWORD` dan tanpa akun DB, login admin tertutup.
