# Perbaikan login / redirect sebut.id (branch `fix/login-redirect`)

## Akar masalah (live, 27 Des 2026)

- Deployment production Vercel project `frontend` (root `frontend/`) punya env `NEXT_PUBLIC_APP_HOST=petung-ai.vercel.app`.
- Alias `petung-ai.vercel.app` di-redirect 301 oleh Vercel ke `www.sebut.id`, padahal `www.sebut.id` adalah landing. Akibatnya:
  - `www.sebut.id/login` -> proxy landing host (307) ke `https://petung-ai.vercel.app/login` -> Vercel 301 ke `www.sebut.id/login` -> loop.
  - Semua tautan `appUrl(...)` di landing (`Buka Aplikasi`, `Coba Gratis`, `InstallAppButton`, tautan bantuan) menunjuk `petung-ai.vercel.app` lalu terlempar balik ke landing.
- `app.sebut.id` belum ada di DNS maupun di project Vercel. **Landing tetap di `www.sebut.id`** (redirect apex `sebut.id` -> `www.sebut.id` dibiarkan seperti sekarang).

## Perubahan kode di branch ini

- `src/lib/hosts.ts`: `safeRedirectTarget()` menolak target redirect yang kembali ke host yang sama atau ke landing host, sehingga salah konfigurasi host tidak bisa membuat loop redirect 307.
- `src/proxy.ts`: redirect dari landing host memakai `safeRedirectTarget()`; bila target tidak aman, request dilayani di host saat ini (tanpa loop).
- `tests/hosts.test.ts`, `tests/auth.test.ts`: test loop redirect; callback OAuth di belakang proxy `app.sebut.id`; cookie `Secure/HttpOnly/SameSite=Lax`; `AUTH_COOKIE_DOMAIN=.sebut.id`; redirect setelah login (`/kasir`); logout.
- `.env.example`: dokumentasi env app `app.sebut.id`, landing `www.sebut.id`.

## Perubahan yang perlu dieksekusi owner (belum dilakukan)

### 1. DNS di panel Masterweb untuk `sebut.id`

Tambahkan **satu** record:

| Type | Name/Host | Value/Target | TTL |
| --- | --- | --- | --- |
| `CNAME` | `app` (menjadi `app.sebut.id`) | `cname.vercel-dns.com.` | Otomatis/default |

Jangan ubah record apex `sebut.id` (A `216.198.79.1`) maupun `www` (CNAME ke `sebut.id`) yang sekarang. Setelah record tersimpan, cek: `dig +short CNAME app.sebut.id` harus berisi `cname.vercel-dns.com.`.

### 2. Domain di Vercel (project `frontend`)

- Project Settings -> Domains -> Add: `app.sebut.id` (tanpa redirect ke domain lain).
- Biarkan `www.sebut.id` dan `sebut.id -> www.sebut.id (308)` seperti sekarang. Jangan tambahkan redirect apex/app baru.

### 3. Environment Variable Production (project `frontend`)

| Env | Nilai baru |
| --- | --- |
| `NEXT_PUBLIC_APP_HOST` | `app.sebut.id` (ganti dari `petung-ai.vercel.app`) |
| `NEXT_PUBLIC_APP_URL` | (kosongkan; tidak dipakai) |
| `NEXT_PUBLIC_LANDING_HOST` | (kosongkan; default `sebut.id,www.sebut.id`) |
| `NEXT_PUBLIC_DASHBOARD_HOST` | biarkan nilai yang sekarang |
| `GOOGLE_REDIRECT_URI` | (kosongkan; otomatis `https://app.sebut.id/api/auth/google/callback`) |
| `AUTH_COOKIE_DOMAIN` | (kosongkan; cookie host-only `app.sebut.id`) |

Env `NEXT_PUBLIC_*` di-inline saat build, jadi wajib redeploy production setelah mengubahnya.

### 4. Google Cloud Console (satu callback baru)

Di OAuth 2.0 Client ID yang dipakai `GOOGLE_CLIENT_ID`, tambahkan tepat satu Authorized redirect URI:

```
https://app.sebut.id/api/auth/google/callback
```

(URI lama `petung-ai.vercel.app` / `petung-ai-dashboard.vercel.app` boleh dibiarkan; jangan hapus sampai verifikasi selesai.) Tanpa URI ini Google mengembalikan `redirect_uri_mismatch`. Karena ini setelan Google Cloud, owner/Mandor yang mengeksekusi; jangan diedit otomatis.

## Verifikasi setelah eksekusi

```bash
# DNS
dig +short CNAME app.sebut.id
# landing tetap hidup di www
curl -sI https://www.sebut.id/ | grep -i '^HTTP'
curl -s https://www.sebut.id/ | grep -o 'https://app.sebut.id[^" ]*' | sort -u | head
# app login tidak loop
curl -sI https://app.sebut.id/login | grep -iE '^HTTP|^location'
curl -sIL --max-redirs 5 https://app.sebut.id/login | grep -iE '^HTTP|^location'
# auth URL memakai callback app.sebut.id
curl -sI 'https://app.sebut.id/api/auth/google?next=%2Fkasir' | grep -i '^location'
# API tanpa sesi tetap 401
curl -s -o /dev/null -w '%{http_code}\n' https://app.sebut.id/api/v1/transactions
```

Manual: buka `https://www.sebut.id/` (landing normal, link mengarah `app.sebut.id`) -> `Buka Aplikasi` -> login Google -> kembali ke `https://app.sebut.id/kasir`; buka `/owner`, `/dashboard`, `/settings`; refresh tetap login; logout kembali ke `/login`.

## Rollback

- Vercel: Deployments -> pilih deployment production sebelumnya (`frontend-6ijqysod7` saat hotfix allowlist; atau `frontend-e4eslrfu8` sebelum hotfix) -> Promote to Production.
- Kembalikan env `NEXT_PUBLIC_APP_HOST` ke nilai sebelumnya lalu redeploy; domain `app.sebut.id` boleh dilepas/dibiarkan (tidak dipakai env lama).
- Google Cloud: URI callback baru tidak mengganggu rollback; hapus hanya bila owner mau.
- Kode: branch ini tidak menyentuh database; rollback cukup deploy commit `5be8d22` (main saat ini) atau revert commit branch.
