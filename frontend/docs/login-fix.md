# Perbaikan login / redirect sebut.id (tanpa subdomain app)

## Temuan (28 Des 2026, read-only)

- Project Vercel `frontend` (root `frontend/`) punya domain:
  - `www.sebut.id` (tanpa redirect) — dipakai landing + app.
  - `sebut.id` -> redirect 308 ke `www.sebut.id`.
  - `petung-ai.vercel.app` -> **redirect 301 ke `www.sebut.id`** (domain ini milik project `frontend`, bukan project `petung-ai`).
  - `petung-ai-dashboard.vercel.app` (tanpa redirect).
- Project `petung-ai` hanya memiliki domain `petungold.vercel.app`; `petung-ai.vercel.app` bukan milik project itu.
- Env production `NEXT_PUBLIC_APP_HOST` sudah lama diisi `petung-ai.vercel.app`. Karena domain itu 301 ke `www`, proxy lama (`www /login` -> 307 `petung-ai.vercel.app/login` -> 301 `www/login`) membuat loop.
- `https://www.sebut.id/api/auth/google` sudah sampai ke Google dengan `redirect_uri=https://www.sebut.id/api/auth/google/callback` (callback www sudah terdaftar). Jadi login cukup dijalankan langsung di `www.sebut.id`; `app.sebut.id` tidak dibutuhkan sekarang dan bisa menyusul.

## Perubahan kode di branch ini

- `src/lib/hosts.ts`: default app + landing = `https://www.sebut.id`; `resolveAppUrl()` mengabaikan alias lama `petung-ai.vercel.app` / `petung-ai-dashboard.vercel.app` (jatuh ke default www) sehingga tidak pernah mengarah ke sana; `safeRedirectTarget()` juga menolak host alias lama. `app.sebut.id` tetap bisa dipakai nanti lewat override env.
- `src/proxy.ts`: di host landing (`sebut.id`/`www.sebut.id`), `/` tetap rewrite ke `/landing`, tetapi path app (`/login`, `/kasir`, `/dashboard`, `/admin`, `/r/...`, dll.) dilayani langsung di host yang sama — tidak ada redirect ke host lain. Auth aktif tanpa sesi mengalihkan ke `/login?next=...` di host yang sama.
- OAuth memakai `requestOrigin` (x-forwarded-host `www.sebut.id`): authorization + token memakai callback `https://www.sebut.id/api/auth/google/callback`; cookie `petung_oauth`/`petung_session` host-only (`www.sebut.id`), `Secure`, `HttpOnly`, `SameSite=Lax`; setelah login kembali ke `https://www.sebut.id/<next>`.
- `.env.example`: dokumentasi default `www.sebut.id` dan callback www.
- Test: `tests/hosts.test.ts` (default www, alias lama diabaikan, `/login` di www tidak redirect, `/kasir` redirect ke `/login` di www, admin/referral tetap jalan); `tests/auth.test.ts` (alur OAuth lengkap di www: callback, cookie, redirect `/kasir`, `/api/auth/me`).

## Env production yang perlu diubah saat rilis (owner/operator)

| Env | Nilai |
| --- | --- |
| `NEXT_PUBLIC_APP_HOST` | `www.sebut.id` (atau kosongkan; default sekarang `www.sebut.id`) |
| `NEXT_PUBLIC_APP_URL` | kosongkan |
| `NEXT_PUBLIC_LANDING_URL` | `https://www.sebut.id` (opsional) |
| `GOOGLE_REDIRECT_URI` | kosongkan (otomatis `https://www.sebut.id/api/auth/google/callback`) |
| `AUTH_COOKIE_DOMAIN` | kosongkan (cookie host-only `www.sebut.id`) |
| `ALLOWED_LOGIN_EMAILS` | tetap hanya email owner (jangan tambah akun lain) |
| `ACCESS_ENFORCEMENT_ENABLED` | tetap kosong/tidak diset (penguncian 7 hari mati) |

`NEXT_PUBLIC_*` di-inline saat build, jadi redeploy production setelah mengubah env. Berkat sanitasi di `hosts.ts`, kode baru tetap tidak mengarah ke `petung-ai.vercel.app` meskipun env lama belum sempat diubah.

Tidak perlu perubahan DNS atau Google Cloud Console untuk login www (callback www sudah terdaftar). `app.sebut.id` bisa ditambahkan nanti: CNAME `app` -> `cname.vercel-dns.com`, tambah domain + callback `https://app.sebut.id/api/auth/google/callback` di Google Cloud, lalu set `NEXT_PUBLIC_APP_HOST=app.sebut.id` dan redeploy.

## Verifikasi setelah deploy

```bash
# login harus 200 langsung di www (bukan 307 ke petung-ai)
curl -sI https://www.sebut.id/login | grep -iE '^HTTP|^location'
# app path tanpa sesi diarahkan ke www/login, bukan petung-ai
curl -sI https://www.sebut.id/kasir | grep -iE '^HTTP|^location'
# OAuth start memakai callback www yang sudah terdaftar
curl -sI 'https://www.sebut.id/api/auth/google?next=%2Fkasir' | grep -i '^location'
# landing tetap 200 dan tautan aplikasi ke www.sebut.id (tidak ada petung-ai)
curl -sI https://www.sebut.id/ | grep -i '^HTTP'
curl -s https://www.sebut.id/ | grep -o 'https://[^" ]*' | grep -E 'petung-ai|app\.sebut' | head
curl -s https://www.sebut.id/ | grep -o 'https://www\.sebut\.id[^" ]*' | sort -u | head
# API tanpa sesi 401
curl -s -o /dev/null -w '%{http_code}\n' https://www.sebut.id/api/v1/transactions
```

Manual: buka `https://www.sebut.id/` -> `Buka Aplikasi` -> `https://www.sebut.id/login` (tidak loop) -> login Google dengan akun owner yang ada di `ALLOWED_LOGIN_EMAILS` -> kembali ke `https://www.sebut.id/kasir`; buka `/owner`, `/dashboard`, `/settings`; refresh tetap login; logout kembali ke `/login`. Akun non-allowlist ditolak.

## Rollback

- Vercel: Deployments -> promote deployment production sebelumnya (`frontend-nuch4p12c-artomilys-projects.vercel.app` / `dpl_J5ytztN6HGooSVwbdEQ21PQ7bB` saat rilis ini disiapkan).
- Env: bila perlu kembali ke nilai lama; jangan mengembalikan `NEXT_PUBLIC_APP_HOST` ke `petung-ai.vercel.app` karena domain itu 301 ke www (loop lama). Lebih aman kosongkan atau `www.sebut.id`.
- Tidak ada perubahan database dari perbaikan login ini.
