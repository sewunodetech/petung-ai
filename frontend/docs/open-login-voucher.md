# Login terbuka + wajib voucher + batas AI

## 1. Mode login (`LOGIN_ACCESS_MODE`)
- `LOGIN_ACCESS_MODE=open`: semua akun Google dengan email terverifikasi boleh login. `ALLOWED_LOGIN_EMAILS` diabaikan (boleh tetap terisi).
- Kosong / `allowlist` / nilai lain: tetap mode allowlist; allowlist kosong = semua ditolak (tidak pernah dianggap terbuka).
- Berlaku di mulai login (`/api/auth/google`), callback, dan pengecekan sesi yang sudah ada (`getSessionUser`).
- Pesan penolakan allowlist di `/login`: "Akun Google ini belum diizinkan masuk. Coba akun lain."
- Akun baru (terdaftar setelah rilis) diarahkan ke `/voucher` setelah callback login.

## 2. Gerbang akses & voucher
- Akses selalu ditegakkan di server; env `ACCESS_ENFORCEMENT_ENABLED` tidak bisa mematikannya.
- Status akses: `exempt` (akun sebelum rilis; migrasi `access_grandfather_v1` + `growth_v1`), `active` (voucher/admin), `expired` (riwayat read-only), `none` (wajib voucher).
- `none`: semua API fitur 403 ("Masukkan kode voucher terlebih dahulu..."). Yang tetap boleh: `/api/v1/access`, redeem voucher, support, profil (`GET/PUT /api/v1/settings/profile`), auth/logout.
- `expired`: GET riwayat/menu/laporan/profil/support boleh; tulis baru (transaksi, menu, voice/AI, struk) 403 ("Masa gratis sudah habis...").
- Halaman `/voucher`: satu kolom kode, tombol "Pakai kode", penjelasan, tautan Bantuan, tombol Keluar; tidak menampilkan kode `SEBUT7HARI`. `AccessGate` mengalihkan akun `none` dari halaman fitur ke `/voucher` (Settings tetap boleh untuk profil/bantuan).
- Kode salah/habis/kedaluwarsa/tidak aktif/sudah dipakai memberi pesan jelas. Percobaan dibatasi 5x per 15 menit per toko (429).
- Sisa hari tampil di Pengaturan (`Aktif · sisa X hari`; `Masa gratis habis · sisa 0 hari`).

## 3. Referral
Aturan lama: akun diajak langsung dapat 7 hari (`referral_invite`), pengajak dapat hadiah setelah transaksi pertama.
Aturan baru: tautan referral tetap dicatat saat mendaftar (status `pending`), tanpa hari gratis langsung. Hadiah pengajak (default 14 hari, setelan admin 14/30 tetap ada) diberikan bersamaan saat akun yang diajak berhasil memakai kode voucher. Akun kosong tidak menghasilkan hadiah. Voucher yang dibatalkan referral tetap menjadi hak akun yang diajak.

## 4. Batas pemakaian AI per akun (WIB)
- Tabel `ai_usage` (migrasi `ai_limits_v1`), kunci `(store_id, hari WIB, jenis)`.
- 100 panggilan suara/hari: `/api/v1/transcribe`, `/api/v1/orders/parse`, `/api/v1/owner/batches/summarize`.
- 30 panggilan foto struk/hari: `/api/v1/receipts/parse`.
- Habis: HTTP 429 + `Retry-After` detik sampai tengah malam WIB, pesan "Batas harian suara (100 per akun) sudah habis. Coba lagi besok." / "Batas harian foto struk (30 per akun) sudah habis. Coba lagi besok."

## 5. Catatan isolasi data
- Semua data toko memakai `store_id` dari sesi server; parameter `storeId` dari klien diabaikan.
- Tidak ada fitur "kasbon" terpisah di kode ini; catatan "bon" tersimpan di `transactions.note` dan ikut isolasi transaksi.
- Halaman admin tetap memakai login admin terpisah (`ADMIN_PASSWORD` env atau akun DB); tanpa `ADMIN_PASSWORD` dan tanpa akun DB, login admin tertutup.
