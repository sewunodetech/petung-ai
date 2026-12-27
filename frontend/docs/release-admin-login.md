# Rilis `release/admin-data-login` — data admin real + perbaikan login

Status: **lokal, belum di-push / deploy / menyentuh production.** Menunggu izin owner.

Branch rilis lokal: `release/admin-data-login` di atas `main` (`182aead`), berisi:
- `feat/admin-growth`: `2f6263c`, `d887d83` (plus merge main `e6587db`)
- `fix/login-redirect`: `2d70a56`, `0a64508`
- merge rilis: `2e1e452`

Deployment production terakhir (target rollback): `frontend-nuch4p12c-artomilys-projects.vercel.app` (`dpl_J5ytztN6HGooSVwbdEQ21PQ7bB`), alias `www.sebut.id` aktif. `main` production = `182aead` (hanya tenancy).

## Prasyarat wajib (sebelum deploy)

1. **Izin owner** dan jadwal singkat; jangan push/deploy sebelum ada izin.
2. **Backup database baru** (wajib, di luar repo, mode 600):
   ```bash
   cd frontend
   node --env-file=.env.local scripts/backup-db.mjs --out ~/Downloads/mandor/sebut-ai/backup
   ```
   Env production `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` diisi dari Vercel/password manager owner; jangan tulis token di chat/dokumen. Skrip membaca database secara read-only, menulis file `sebut-prod-<waktu>.sql`, lalu memulihkannya ke DB sementara untuk memastikan `integrity_check=ok` dan jumlah baris semua tabel sama. Catat nama file + sha256 + angka `transactions/menu_items/users/sessions`. Backup lama `sebut-prod-20261227-171808.sql` tetap disimpan.
3. **Uji migrasi di salinan backup production** (sudah dilakukan pada salinan `sebut-prod-20261227-171808.sql`):
   - Dipulihkan ke SQLite lokal, lalu migrasi `tenancy_v1` + `growth_v1` + `admin_metrics_v1` + schema admin dijalankan dua kali.
   - Hasil: `users 4, sessions 6, transactions 128, menu_items 17, voice_events 9, settings 1` sama sebelum/sesudah; 128 transaksi legacy tetap unik/tidak berubah; `legacyUnownedTx=128`, `legacyUnownedVoice=9`; marker `tenancy_v1`, `growth_v1`, `admin_metrics_v1` masing-masing 1 baris; `stores.is_demo` ada; tabel admin/growth dibuat; semua fungsi halaman data berjalan tanpa error.
4. **Keamanan login tetap terkunci**:
   - `ALLOWED_LOGIN_EMAILS` production tetap berisi **hanya email owner** (jangan tambah akun lain).
   - `ACCESS_ENFORCEMENT_ENABLED` tetap **kosong/tidak diset** (penguncian setelah 7 hari mati; default kode off).
   - Jangan mencetak email owner, token, atau kata sandi di chat/log.

## Tahap 1 — deploy kode (aman walau DNS/Google belum siap)

Bagian login baru **belum diaktifkan** di tahap ini: DNS `app.sebut.id` masih NXDOMAIN dan callback Google masih `redirect_uri_mismatch`, jadi env host tetap seperti sekarang sampai tahap 2 siap.

1. Setelah izin: merge `release/admin-data-login` ke `main` (fast-forward/merge), push ke `origin/main`, lalu deploy production project Vercel `frontend` (root `frontend/`). Catat deployment ID baru sebagai target rollback tahap 1.
2. Biarkan env production yang sekarang untuk sementara: `NEXT_PUBLIC_APP_HOST` tetap nilai lama, `ALLOWED_LOGIN_EMAILS` hanya email owner, `ACCESS_ENFORCEMENT_ENABLED` tidak diset. Kode `fix/login-redirect` hanya mencegah loop redirect yang jelas; perilaku login belum berubah dan tetap di balik allowlist.
3. Migrasi berjalan lazy saat request pertama: `tenancy_v1` (sudah ada di production), `growth_v1`, `admin_metrics_v1`, lalu tabel `admin_*` saat admin console diakses. Semua aditif dan aman untuk instance lama yang masih hidup; tidak perlu migrasi manual terpisah.
4. **Buat akun admin** dengan env database production (jangan pakai kata sandi contoh; pilih kata sandi >=12 karakter sendiri dan jangan simpan di dokumen/chat):
   ```bash
   cd frontend
   # isi TURSO_DATABASE_URL & TURSO_AUTH_TOKEN production dari password manager/Vercel
   ADMIN_PASSWORD='<kata-sandi-pilihan-owner>' npm run admin:create -- <username> super_admin
   ```
   Ini hanya menulis hash scrypt ke `admin_users` di database (password env tidak disimpan di Vercel). Untuk role baca-saja pakai `analyst` (tanpa akses ke rincian identitas/voucher/pengguna/log). Jangan jalankan dengan kredensial production sebelum backup selesai dan izin diberikan.
5. Cek setelah deploy (read-only):
   - `curl -sI https://www.sebut.id/` -> 200 landing; `/admin/login` -> 200.
   - Login admin di `/admin`, cek Ringkasan/Akuisisi/Funnel/Pemakaian fitur/Retensi/Produk terlaris/Feedback menampilkan baris sumber data + waktu pembaruan; angka kosong menampilkan "Belum ada data."; menu tidak lagi memuat Wilayah & Error & uptime; halaman Pengguna punya tombol "Tandai demo".
   - `node --env-file=.env.local scripts/legacy-counts.mjs` -> transaksi 128, legacy 128, menu 17, voice event 9, users 4, sessions 6 tetap sama; tabel `stores`/admin boleh bertambah.
   - API tanpa sesi tetap 401; analyst tidak bisa membuka halaman super admin.

## Tahap 2 — aktifkan login baru (hanya setelah DNS + Google benar)

Jangan mulai tahap ini selama `dig +short CNAME app.sebut.id` masih kosong/NXDOMAIN atau callback Google belum terdaftar.

1. **DNS Masterweb** untuk `sebut.id`: tambah satu record `CNAME app -> cname.vercel-dns.com.` (jangan ubah apex/www yang ada). Cek `dig +short CNAME app.sebut.id` harus berisi `cname.vercel-dns.com.`.
2. **Vercel** project `frontend`: tambah domain `app.sebut.id` tanpa redirect (biarkan `www.sebut.id` dan redirect apex).
3. **Google Cloud Console** OAuth client yang dipakai `GOOGLE_CLIENT_ID`: tambah Authorized redirect URI `https://app.sebut.id/api/auth/google/callback` (boleh biarkan URI lama).
4. **Env production Vercel**:
   | Env | Nilai |
   | --- | --- |
   | `NEXT_PUBLIC_APP_HOST` | `app.sebut.id` |
   | `NEXT_PUBLIC_APP_URL` | kosongkan |
   | `NEXT_PUBLIC_LANDING_HOST` | kosongkan (default `sebut.id,www.sebut.id`) |
   | `NEXT_PUBLIC_LANDING_URL` | `https://www.sebut.id` |
   | `GOOGLE_REDIRECT_URI` | kosongkan |
   | `AUTH_COOKIE_DOMAIN` | kosongkan |
   | `NEXT_PUBLIC_DASHBOARD_HOST` | biarkan nilai sekarang |
   | `ALLOWED_LOGIN_EMAILS` | tetap hanya email owner |
   | `ACCESS_ENFORCEMENT_ENABLED` | tetap kosong / tidak diset |
   Env `NEXT_PUBLIC_*` di-inline saat build: wajib redeploy production setelah perubahan (catat deployment ID baru).
5. Verifikasi (lihat juga `docs/login-fix.md`):
   - `curl -sI https://app.sebut.id/login` tidak loop (`curl -sIL --max-redirs 5 ...`).
   - `curl -sI 'https://app.sebut.id/api/auth/google?next=%2Fkasir'` -> `location` ke Google dengan `redirect_uri=https://app.sebut.id/api/auth/google/callback`.
   - Login manual owner dari `www.sebut.id` -> `Buka Aplikasi` -> Google -> kembali ke `https://app.sebut.id/kasir`; akun non-allowlist ditolak.
   - Setelah owner berhasil login, akun+toko owner terbentuk di production; langkah `legacy-transfer` (dry-run dulu, cocokkan angka, baru `--apply`) adalah pekerjaan terpisah setelah izin.

## Rollback

1. **Kode/UI**: Vercel Deployments -> pilih deployment production sebelumnya -> Promote to Production. Target sebelum rilis ini: `frontend-nuch4p12c-artomilys-projects.vercel.app` (`dpl_J5ytztN6HGooSVwbdEQ21PQ7bB`); bila tahap 1 sudah deploy, pakai deployment ID yang dicatat saat tahap 1.
2. **Env tahap 2**: kembalikan `NEXT_PUBLIC_APP_HOST` ke nilai lama dan redeploy (domain `app.sebut.id` boleh dilepas/dibiarkan). `ALLOWED_LOGIN_EMAILS` tetap hanya owner dan `ACCESS_ENFORCEMENT_ENABLED` tetap kosong. Google callback baru tidak mengganggu rollback.
3. **Kode lama tetap kompatibel**: `growth_v1` hanya menambah tabel; `admin_metrics_v1` hanya menambah `stores.is_demo INTEGER NOT NULL DEFAULT 0`. Kode `182aead` mengabaikan kolom/tabel baru.
4. **Bersihkan schema baru (opsional, hanya bila owner minta)**: `ALTER TABLE stores DROP COLUMN is_demo; DELETE FROM migrations WHERE name='admin_metrics_v1';` lalu drop tabel `growth_v1`/`admin_*` sesuai `docs/growth-admin.md` dan `docs/tenancy-v1.md`. Jangan jalankan tanpa backup; jangan sentuh data legacy.
5. **Restore penuh**: hanya bila data rusak. Hentikan traffic, pulihkan file backup tahap 1 ke database production (semua data baru setelah backup—termasuk akun admin/voucher baru—hilang), lalu deploy build sebelumnya. Cocokkan dengan `scripts/legacy-counts.mjs`.
6. **Akun admin**: bila perlu nonaktifkan `UPDATE admin_users SET disabled=1 WHERE username='<username>';` (tabel admin tidak memengaruhi aplikasi pengguna).

## Bukti lokal (sebelum rilis)

- `npm run lint` lulus; `npm test` 203 lulus; `npm run build` lulus (production build lokal).
- Uji migrasi salinan backup production di atas.
- Demo lokal `http://localhost:3111` (DB file `.local/demo/demo.db`, tanpa menyentuh production) + screenshot halaman data 390/1440 di `~/Downloads/mandor/sebut-ai/ui-real/`.
