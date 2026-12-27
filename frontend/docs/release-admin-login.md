# Rilis `release/admin-data-login` — data admin real + login langsung di www.sebut.id

Status: **lokal, belum di-push / deploy / menyentuh production.** Menunggu lolos dari Mandor/owner.

Branch rilis lokal: `release/admin-data-login` di atas `main` (`182aead`):
- `feat/admin-growth`: `2f6263c`, `d887d83` (plus merge main `e6587db`)
- `fix/login-redirect`: `2d70a56`, `0a64508` + perbaikan login www (lihat `docs/login-fix.md`)
- merge rilis: `2e1e452`; runbook/skrip backup: `fecd44d`; perapian UI data + login www: commit terbaru branch ini.

Deployment production terakhir (target rollback): `frontend-nuch4p12c-artomilys-projects.vercel.app` (`dpl_J5ytztN6HGooSVwbdEQ21PQ7bB`, commit `182aead`, 28 Des 2026 00:18 WIB). `main` production = `182aead`; tidak ada deployment/env/domain asing di project `frontend`.

## Prasyarat wajib (sebelum deploy)

1. **Izin/lolos dari Mandor** dan backup database baru (di luar repo, mode 600):
   ```bash
   cd frontend
   node --env-file=.env.local scripts/backup-db.mjs --out ~/Downloads/mandor/sebut-ai/backup
   ```
   Env production `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` diisi dari Vercel/password manager owner; jangan tulis token/rahasia di chat/dokumen. Skrip read-only, menulis `sebut-prod-<waktu>.sql`, lalu memverifikasi restore (`integrity_check=ok`, jumlah baris semua tabel sama). Catat nama file + sha256 + angka `transactions/menu_items/users/sessions`.
2. **Uji migrasi pada salinan backup** sudah dilakukan pada `sebut-prod-20261227-171808.sql` (lihat `~/Downloads/mandor/sebut-ai/ui-real/HASIL.md`): semua jumlah tabel lama tetap, 128 transaksi legacy identik, marker `tenancy_v1`/`growth_v1`/`admin_metrics_v1` masing-masing 1, smoke semua metrik baru tanpa error.
3. **Keamanan login tetap**:
   - `ALLOWED_LOGIN_EMAILS` production tetap **hanya email owner**.
   - `ACCESS_ENFORCEMENT_ENABLED` tetap **kosong/tidak diset** (penguncian 7 hari mati).
   - Jangan mencetak email owner, token, atau kata sandi di chat/log.
4. **Login www**: callback `https://www.sebut.id/api/auth/google/callback` sudah terdaftar di Google Cloud dan DNS www sudah mengarah ke project `frontend`; tidak perlu `app.sebut.id` sekarang.

## Langkah deploy (setelah lolos)

1. Merge `release/admin-data-login` ke `main`, push `origin/main` (dari `182aead` menjadi commit rilis ini; tidak menimpa pekerjaan lain karena tidak ada commit/deployment asing).
2. **Env production Vercel project `frontend`** (sebelum/bersamaan dengan deploy):
   - `NEXT_PUBLIC_APP_HOST=www.sebut.id` (atau kosongkan; default kode sekarang `https://www.sebut.id`). Jangan biarkan `petung-ai.vercel.app` (domain itu 301 ke www).
   - `NEXT_PUBLIC_APP_URL` kosongkan; `NEXT_PUBLIC_LANDING_URL=https://www.sebut.id` (opsional); `GOOGLE_REDIRECT_URI` kosongkan; `AUTH_COOKIE_DOMAIN` kosongkan.
   - `NEXT_PUBLIC_DASHBOARD_HOST` biarkan nilai sekarang.
   - `ALLOWED_LOGIN_EMAILS` tetap hanya email owner; `ACCESS_ENFORCEMENT_ENABLED` tetap kosong.
   Env `NEXT_PUBLIC_*` di-inline saat build: deploy setelah env diubah. Kode `hosts.ts` mengabaikan alias `petung-ai.vercel.app` / `petung-ai-dashboard.vercel.app` sehingga tidak akan mengarah ke sana meskipun env lama masih ada.
3. Deploy production project `frontend` (root `frontend/`). Catat deployment ID baru sebagai target rollback. Migrasi berjalan lazy saat request pertama: `tenancy_v1` (sudah ada), `growth_v1`, `admin_metrics_v1`, lalu tabel `admin_*` saat admin console diakses. Semua aditif; instance lama aman.
4. **Login admin tetap tertutup** selama `ADMIN_PASSWORD` belum diisi owner. Jangan membuat admin lewat CLI/env saat rilis. Owner mengisi sendiri di Vercel (jangan mengirim nilai ke siapa pun):
   1. Vercel project `frontend` -> Settings -> Environment Variables -> Add New.
   2. Key `ADMIN_PASSWORD`, value kata sandi pilihan owner minimal 12 karakter, environment **Production** (opsional `ADMIN_USERNAME`, default `admin`). Save.
   3. Deployments -> deployment production terbaru -> **Redeploy** (env server baru berlaku setelah redeploy).
   4. Buka `https://www.sebut.id/admin/login`, username `admin` (atau `ADMIN_USERNAME`), masukkan kata sandi tadi. Kode mencocokkan env; saat login pertama berhasil, baris admin dibuat dengan hash acak (bukan kata sandi env), jadi env `ADMIN_PASSWORD` tetap satu-satunya gerbang login. Kosongkan/hapus env lalu redeploy untuk menutup login admin baru; ganti nilainya lalu redeploy untuk rotasi.
   Selama env kosong/`<12` karakter dan belum ada akun admin DB, POST `/api/admin/login` gagal dan semua API admin 401/tertutup.
5. Cek setelah deploy (read-only):
   - `curl -sI https://www.sebut.id/login` -> 200 tanpa `location` (tidak loop / tidak ke petung-ai).
   - `curl -sI https://www.sebut.id/kasir` -> 307 ke `https://www.sebut.id/login?next=%2Fkasir` (host sama).
   - `curl -sI 'https://www.sebut.id/api/auth/google?next=%2Fkasir'` -> `location` ke Google dengan `redirect_uri=https%3A%2F%2Fwww.sebut.id%2Fapi%2Fauth%2Fgoogle%2Fcallback`.
   - `https://www.sebut.id/` -> 200 landing; tautan aplikasi mengarah ke `www.sebut.id`, tidak ada `petung-ai.vercel.app`/`app.sebut.id`.
   - Login admin `/admin`, cek Ringkasan/Akuisisi/Funnel/Pemakaian fitur/Retensi/Produk terlaris/Feedback menampilkan baris `Dari ... Diperbarui ...`; menu tanpa Wilayah & Error & uptime; Pengguna punya tombol titik tiga (`⋯`) berisi Detail / Tandai demo; Log akses default menyembunyikan kunjungan halaman dengan tautan "Tampilkan kunjungan halaman".
   - `node --env-file=.env.local scripts/legacy-counts.mjs` -> transaksi 128, legacy 128, menu 17, voice event 9, users 4, sessions 6 tetap sama; tabel `stores`/admin boleh bertambah.
   - API tanpa sesi tetap 401; analyst tidak bisa membuka halaman super admin.
6. Login manual owner dengan akun di `ALLOWED_LOGIN_EMAILS`: dari `www.sebut.id` -> login Google -> kembali ke `https://www.sebut.id/kasir`; refresh tetap login; logout kembali ke `/login`; akun non-allowlist ditolak. Setelah owner berhasil login, akun+toko owner terbentuk; `legacy-transfer` tetap pekerjaan terpisah (dry-run dulu, cocokkan angka, baru `--apply`).

## Rollback

1. **Kode/UI**: Vercel Deployments -> pilih deployment production sebelumnya -> Promote to Production. Target sebelum rilis: `frontend-nuch4p12c-artomilys-projects.vercel.app` (`dpl_J5ytztN6HGooSVwbdEQ21PQ7bB`, commit `182aead`); bila sudah deploy, pakai deployment ID yang dicatat.
2. **Env**: kosongkan atau `NEXT_PUBLIC_APP_HOST=www.sebut.id` (jangan kembalikan ke `petung-ai.vercel.app` karena 301 ke www dan membuat loop di kode lama); `ALLOWED_LOGIN_EMAILS` tetap hanya owner; `ACCESS_ENFORCEMENT_ENABLED` tetap kosong. Bila rollback hanya kode UI admin, login fix bisa tetap dipertahankan di deployment sebelumnya; untuk kembali persis ke `182aead`, login akan kembali seperti semula (belum diperbaiki).
3. **Database**: `growth_v1` hanya menambah tabel; `admin_metrics_v1` hanya menambah `stores.is_demo INTEGER NOT NULL DEFAULT 0`. Kode `182aead` mengabaikan kolom/tabel baru. Opsional bila owner minta: `ALTER TABLE stores DROP COLUMN is_demo; DELETE FROM migrations WHERE name='admin_metrics_v1';` lalu drop tabel `growth_v1`/`admin_*` sesuai `docs/growth-admin.md`; jangan sentuh data legacy.
4. **Restore penuh**: hanya bila data rusak—hentikan traffic, pulihkan backup baru ke production (data setelah backup termasuk admin/voucher baru hilang), deploy build sebelumnya, cocokkan `scripts/legacy-counts.mjs`.
5. **Akun admin**: hapus `ADMIN_PASSWORD` (dan opsional `ADMIN_USERNAME`) dari env Vercel lalu redeploy untuk menutup login admin berbasis env; nonaktifkan akun DB dengan `UPDATE admin_users SET disabled=1 WHERE username='<username>';`. Sesi admin yang masih berjalan kedaluwarsa maksimal 12 jam.

## Bukti lokal

- `npm run lint` lulus; `npm test` 208 lulus; `npm run build` lulus.
- Demo lokal `http://localhost:3111` (DB file `.local/demo/demo.db`, data sintetis) dan screenshot 390/1440 di `~/Downloads/mandor/sebut-ai/ui-real-v2/`.
- Uji login lokal: proxy `/login` di `Host: www.sebut.id` 200 tanpa redirect; `/kasir` -> `/login?next=...` di www; `/api/auth/google` -> callback www; unit test OAuth www + mock Google lolos (cookie host-only Secure/HttpOnly/SameSite=Lax, redirect `/kasir`).
