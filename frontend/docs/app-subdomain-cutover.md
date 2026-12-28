# B4: pindah aplikasi ke app.sebut.id (www tetap landing)

Tanggal: 28 Des 2026.

## Arsitektur setelah pindah
- `https://www.sebut.id/` dan `https://sebut.id/` tetap landing (Vercel redirect apex -> www; `/` rewrite ke `/landing`).
- `https://app.sebut.id` melayani aplikasi PWA + login Google. Callback OAuth: `https://app.sebut.id/api/auth/google/callback` (sudah didaftarkan owner di Google Cloud; callback www lama tetap ada).
- Semua path aplikasi di host landing (`/login`, `/kasir`, `/dashboard`, `/owner`, `/struk`, `/close`, `/settings`, `/voucher`, `/admin`, `/r/<kode>`, dst.) diarahkan `307` ke `https://app.sebut.id/<path><query>` sehingga path, `next`, dan kode referral terbawa. Redirect sengaja `307` (sementara) agar rollback tidak tersangkut cache browser.
- `/landing`, `/manifest.webmanifest`, `/sw.js`, `/silero-worker.js` tetap dilayani di www (halaman depan); API tidak diubah.
- Cookie sesi tetap host-only (`petung_session` di app.sebut.id; `AUTH_COOKIE_DOMAIN` kosong). Pengguna yang sebelumnya login di www perlu login sekali di app; cookie www tidak terbawa.
- Login Google di app memakai `requestOrigin` -> `redirect_uri=https://app.sebut.id/api/auth/google/callback`; cookie `petung_ref`/`sebut_ref` captured on app host via `/r/<kode>`.

## Perubahan kode
- `src/proxy.ts`: di host landing, jika `resolveAppUrl()` menunjuk host lain (bukan landing), redirect 307 path+query ke app host. Jika `NEXT_PUBLIC_APP_HOST` kosong/www (default), perilaku lama (app di www) tetap.
- `src/lib/hosts.ts`: `resolveAppUrl` membaca env publik eksplisit agar `NEXT_PUBLIC_APP_HOST=app.sebut.id` ikut ter-inline di bundle client (tautan dashboard/landing).
- `.env.example`: dokumentasi env B4.
- Test: `tests/hosts.test.ts` (redirect www -> app untuk login/kasir/r/CODE/admin dengan query; app host login/kasir/r; landing tetap di www); `tests/auth.test.ts` (callback app + cookie host-only sudah ada).

## Env Vercel production
| Env | Sebelum | Sesudah |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_HOST` | `www.sebut.id` | `app.sebut.id` |
| `NEXT_PUBLIC_APP_URL` | (tidak ada) | (tidak ada) |
| `NEXT_PUBLIC_LANDING_URL` / `NEXT_PUBLIC_LANDING_HOST` | (tidak ada; default www/sebut.id) | tetap |
| `GOOGLE_REDIRECT_URI` | (tidak ada; otomatis origin) | tetap kosong |
| `AUTH_COOKIE_DOMAIN` | (tidak ada; host-only) | tetap kosong |
| `LOGIN_ACCESS_MODE`, `ALLOWED_LOGIN_EMAILS`, `TURSO_*`, dll | tidak diubah | tidak diubah |

`NEXT_PUBLIC_APP_HOST` di-inline saat build, jadi env diubah lebih dulu lalu deploy commit baru (atau redeploy).

## Domain & sertifikat
- Domain `app.sebut.id` sudah ditambahkan ke project Vercel `frontend` (owner menambah CNAME `app` -> `9285ee5bd524efe5.vercel-dns-017.com.`).
- `vercel domains verify app.sebut.id` -> `status: ok`, `verified`, `misconfigured: false`; IP terbaca 216.198.79.65 / 64.29.17.65.
- Sertifikat Let's Encrypt untuk `app.sebut.id` diterbitkan lewat `vercel certs issue app.sebut.id` (cert entry baru; TLS verify ok, HSTS aktif).
- Uji login start sebelum cutover: `/api/auth/google?next=%2Fkasir` di app -> `redirect_uri=https%3A%2F%2Fapp.sebut.id%2Fapi%2Fauth%2Fgoogle%2Fcallback`; halaman Google 200 "Sign in" tanpa `redirect_uri_mismatch`.

## Backup & rollback
- Backup DB sebelum B4: `~/Downloads/mandor/sebut-ai/backup/sebut-prod-pre-b4-20261228-013344.sql` (444K, sha256 `fee82898c7c69315b4622126a22db28ae07d758c23d5fd99b30f389b3e5834ea`, 33 tabel, integrity ok, counts cocok: 128 transaksi, 17 menu, 5 user, 7 sesi). B4 tidak mengubah skema/DB.
- Backup env Vercel production sebelum perubahan: `/private/var/folders/.../opencode/vercel-prod-backup-b4.env` (berisi secret; mode 600; jangan dibagikan).
- Deployment production sebelum B4: `https://frontend-pzg471cnw-artomilys-projects.vercel.app` / `dpl_gCawQUNdWksQr2vniVCw7Thntrh3` (commit `1ddf6bd`).
- Rollback cepat bila masalah:
  1. Vercel env: `NEXT_PUBLIC_APP_HOST=www.sebut.id` (atau hapus) lalu redeploy/promote deployment lama `dpl_gCawQUNdWksQr2vniVCw7Thntrh3` (deployment lama sudah membawa env www saat build).
  2. Jika hanya DNS/domain: hapus domain app dari project atau biarkan DNS; www tetap landing dan tidak terpengaruh redirect selama env app belum aktif.
  3. Tidak ada data pengguna yang dihapus/dimigrasi oleh B4; sesi www lama tetap di DB (cookie host-only).
- Rollback redirects tanpa redeploy tidak mungkin karena perilaku ditentukan env build; gunakan langkah 1.

## Verifikasi produksi setelah deploy
- `https://app.sebut.id/login` 200 + sertifikat valid.
- `https://app.sebut.id/api/auth/google?next=%2Fkasir` -> accounts.google.com dengan `redirect_uri=https://app.sebut.id/api/auth/google/callback`, halaman Google 200 tanpa mismatch.
- `https://www.sebut.id/` 200 landing; link "Buka aplikasi" -> `https://app.sebut.id/kasir`.
- `https://www.sebut.id/login` -> 307 `https://app.sebut.id/login`; `/kasir?x=1` -> 307 app `/kasir?x=1`; `/r/KODE?utm=wa` -> 307 app `/r/KODE?utm=wa`; `/dashboard`, `/settings`, `/voucher` serupa.
- `https://app.sebut.id/r/KODE` -> 302 `/` + Set-Cookie `sebut_ref=KODE` (host-only app); `/kasir` tanpa sesi -> 307 `/login?next=%2Fkasir` di app.
- `/api/healthz` tetap 200; API www lama tetap 401 tanpa sesi (tidak diubah).
