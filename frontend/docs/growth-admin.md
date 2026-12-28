# Admin internal, Voucher, Referral, Pengguna & Support

Branch `feat/admin-growth` (di atas `feat/store-isolation`). Semua data disimpan di database customer (Turso/libSQL) lewat migrasi aditif `growth_v1`; tidak ada data seed/demo.

## Admin terpisah dari akun pengguna

- Tabel `admin_users` (scrypt, role `super_admin`/`analyst`), `admin_sessions` (12 jam), `access_log` (append-only trigger) — terpisah dari `users`/`sessions` Google.
- Cookie `sebut_admin_session` (`HttpOnly`, `SameSite=Strict`, `Secure` di production), bukan `petung_session`. Login pengguna biasa tidak bisa membuka `/admin` maupun `/api/admin/*`.
- Semua route `/api/admin/*` dicek di server (`requireAdminApi`): tanpa sesi admin 401, role analyst pada menu sensitif 403. Proxy tidak mengalihkan `/admin` ke login Google.
- Aksi admin (login, lihat daftar, buat/ubah voucher, ubah setelan referral, batalkan referral, perpanjang/cabut akses, balas/ubah status support, lihat pengguna) ditulis ke `access_log`.
- Login admin bisa diaktifkan owner lewat env Vercel `ADMIN_PASSWORD` (minimal 12 karakter, server-only; opsional `ADMIN_USERNAME`, default `admin`). Saat env kosong/terlalu pendek dan belum ada akun DB, login admin tertutup. Baris `admin_users` env dibuat dengan hash acak, jadi env tetap gerbang login; hapus env + redeploy untuk menutup.
- Alternatif tanpa seed untuk akun DB: `ADMIN_PASSWORD='minimal-12-karakter' npm run admin:create -- <username> [super_admin|analyst]` (hanya dijalankan sadar oleh owner).
- Email/nomor ponsel di daftar admin disamarkan di server (`maskEmail`, `maskPhone`).

## Menu

- Operasional: Ringkasan, **Voucher & Referral**, **Pengguna**, **Bantuan**.
- Data: **Akuisisi**, **Funnel**, **Pemakaian fitur**, **Retensi kohort**, **Produk terlaris**, **Feedback & catatan**.
- Sistem: Log akses.
- **Wilayah** dan **Error & uptime** disembunyikan dari menu (file dan route lama tetap ada, tidak dihapus, memakai tabel analitik lama).
- Setiap halaman admin menampilkan baris sumber data + waktu pembaruan (WIB) dan jumlah toko demo yang dikecualikan (halaman analitik).

## Halaman data dari tabel nyata

Semua angka berasal dari tabel yang sudah ada (`users`, `stores`, `store_profiles`, `transactions`, `referrals`, `voucher_redemptions`, `support_tickets`, `support_messages`, `store_menu_items`), bukan data contoh. Implementasi di `src/lib/server/admin/real-metrics.ts`; tanpa tracking kunjungan/UTM baru dan tanpa data pribadi baru. Hari dihitung WIB (UTC+7); minggu retensi mulai Senin 00:00 WIB. Transaksi valid = `review_status` bukan `pending`/`discarded`.

- **Akuisisi** (30 hari WIB): pendaftar per hari dan asal (ajakan > voucher > langsung).
- **Funnel** (30/90/365 hari): Daftar -> Toko siap (`store_profiles.onboardingComplete`) -> Transaksi pertama -> Aktif 7 hari; median hari ke transaksi pertama; rincian per bulan.
- **Pemakaian fitur** (30 hari): `transactions.source`; suara = `voice`, ketik/manual = `kasir`+`manual`, struk = `receipt`; dibanding 30 hari sebelumnya + jangkauan toko aktif.
- **Retensi kohort** (8 minggu): % akun per kohort minggu pendaftaran yang punya transaksi di minggu ke-N; sel minggu yang belum berjalan kosong.
- **Produk terlaris** (7/30/90 hari, filter kategori): agregat unit/omzet per produk; hanya produk yang terjual di **minimal 3 toko**; tidak ada rincian per warung (route `/admin/products/stores` dihapus).
- **Feedback & catatan**: menghitung dan menampilkan laporan dari menu Bantuan (`support_tickets`/`support_messages`); super admin melihat rincian (email tersamar), analyst hanya agregat.
- **Toko demo**: `stores.is_demo` (migrasi aditif `admin_metrics_v1`). Toko demo dikecualikan dari semua halaman data di atas, Ringkasan, dan jumlahnya ditampilkan. Tandai lewat halaman Pengguna (super admin, tercatat `user.demo.set` di log admin) atau CLI:
  `node --env-file=.env.local scripts/mark-demo-store.mjs --email <email-owner>` / `--store-id <id>` (tambah `--off` untuk melepas).

## Voucher

- Tabel `vouchers` menyimpan kode di database; default `SEBUT7HARI` (7 hari) di-seed oleh migrasi (runtime tidak hardcode kode). Pencocokan abaikan huruf besar/kecil dan semua spasi.
- `voucher_redemptions` unik per `store_id` dan `user_id` (satu akun/toko hanya sekali), `voucher_attempts` membatasi 5 percobaan/15 menit per toko.
- `POST /api/v1/vouchers/redeem` `{code}`: transaksi SQL, cek aktif/tanggal/kuota/pemakaian ganda/konflik referral, lalu `access_grants` kind `voucher` 7×24 jam sejak dipakai. Data toko tidak pernah dihapus saat habis.
- Admin `GET/POST /api/admin/vouchers`, `PATCH /api/admin/vouchers/:id`: buat, ubah, aktif/mati, batas pemakaian, tanggal berlaku; daftar pemakai berisi nama toko, email/HP tersamar, waktu mulai/habis, sisa hari, status.

## Referral

- Tiap akun punya `referral_profiles.code` (8 karakter) dan link `/r/<code>` (route publik menyimpan cookie `sebut_ref` 30 hari).
- Akun baru (hanya user baru pada callback Google) dengan cookie referral dicatat `referrals.status='pending'`; akun diajak dapat 7 hari (`referral_invite`) dan tidak bisa digabung dengan voucher.
- Pengajak dapat hadiah `referral_reward` saat akun yang diajak membeli Paket 1 dan pembayarannya diaktifkan admin. Nilai aktif di `app_settings.referral_reward_days` (pilihan 14, 28, atau 30 hari; default dan nilai aktif 28), diubah di admin Voucher & Referral, tab Referral. Setiap hadiah disimpan sebagai snapshot `reward_days` sehingga hadiah lama tidak berubah. Hari dari beberapa referral dijumlahkan ke masa akses berjalan (`store_access.expires_at`).
- Tidak ada batas per bulan; tidak bisa mengajak diri sendiri; satu akun hanya bisa diajak sekali (`UNIQUE referred_store_id/referred_user_id`).
- Admin bisa membatalkan referral (pending/rewarded) dengan alasan wajib; `cancelReferral` menarik grant terkait dan mengurangi masa akses.
- Status "menunggu" terlihat oleh pengajak (`GET /api/v1/access`) dan admin (`GET /api/admin/referrals`).

## Pengguna & akses

- `store_access` menyimpan `expires_at`, `revoked_at`, `revoke_reason`; `access_grants` ledger hak akses; `access_exempt` mencatat akun yang sudah ada sebelum migrasi `growth_v1` (tidak ikut terkunci).
- `GET /api/admin/users?q=`, `GET /api/admin/users/:id`, `POST /api/admin/users/:id/access` `{action:"extend",days,reason}` atau `{action:"revoke",reason}` (wajib alasan; UI konfirmasi).
- `GET /api/v1/access` untuk pengguna: status akses, sisa hari, info voucher, kode/link referral, daftar ajakan (menunggu/masuk/dibatalkan).
- Pembatasan akses selalu aktif di server (env `ACCESS_ENFORCEMENT_ENABLED` diabaikan): akun `none` ditolak di semua API fitur (kecuali voucher, support, profil, logout); akun `expired` hanya bisa membaca riwayat/menu/laporan/support dan ditolak saat mencatat/mengubah data. Akun `exempt`/`active` bebas. Lihat `docs/open-login-voucher.md`.
- Login admin bisa diaktifkan owner lewat env Vercel `ADMIN_PASSWORD` (min 12 karakter, opsional `ADMIN_USERNAME`, default `admin`). Selama kosong dan belum ada akun DB, login admin tertutup.
- Mode login pelanggan: `LOGIN_ACCESS_MODE=open` membuka untuk semua email Google terverifikasi; kosong/salah tetap allowlist (`ALLOWED_LOGIN_EMAILS`).
- Voucher wajib untuk akun baru (uji coba SEBUT7HARI tetap 7 hari); referral reward diberikan saat pembelian Paket 1 pertama akun diajak diaktifkan admin, bukan saat voucher dipakai; batas AI harian 100 suara / 30 foto struk per akun (tabel `ai_usage`, migrasi `ai_limits_v1`).

## Support

- `support_tickets` + `support_messages`: pengguna `GET/POST /api/v1/support`, `POST /api/v1/support/:id/messages`; admin `GET /api/admin/support?status=`, `POST /api/admin/support/:id/reply`, `POST /api/admin/support/:id/status` (`new`/`in_progress`/`done`). Balasan admin dari status baru mengubah ke `in_progress`; balasan pengguna pada tiket `done` membuka kembali ke `new`.

## Rollback

`growth_v1` hanya menambah tabel; `DROP TABLE` tabel baru dan hapus penanda `growth_v1` dari `migrations`. `admin_metrics_v1` hanya menambah kolom `stores.is_demo INTEGER NOT NULL DEFAULT 0`; kode lama mengabaikannya (kolom boleh dibiarkan, atau `ALTER TABLE stores DROP COLUMN is_demo` lalu hapus penanda `admin_metrics_v1`). Tabel lama (`users`, `sessions`, `transactions`, `stores`, dll.) tidak diubah oleh growth. Saklar pembatasan cukup dihapus/dikosongkan.
