# Perbaikan login / redirect sebut.id (branch `fix/login-redirect`)

## Akar masalah (live, 27 Des 2026)

- Deployment production Vercel project `frontend` (root `frontend/`) punya env `NEXT_PUBLIC_APP_HOST` yang mengarah ke `petung-ai.vercel.app`.
- Alias `petung-ai.vercel.app` di-redirect 301 oleh Vercel ke `www.sebut.id`. Akibatnya:
  - `www.sebut.id/login` -> proxy landing host (307) ke `https://petung-ai.vercel.app/login` -> Vercel 301 ke `www.sebut.id/login` -> loop.
  - Semua tautan `appUrl(...)` di landing (`Buka Aplikasi`, `Coba Gratis`, `InstallAppButton`, tautan bantuan) menunjuk `petung-ai.vercel.app` lalu terlempar balik ke landing.
- `app.sebut.id` dan `dashboard.sebut.id` belum punya record DNS (NS `sebut.id` di Masterweb, bukan Vercel).
- Callback OAuth dihitung dari request origin (`<origin>/api/auth/google/callback`); host app yang benar harus terdaftar di Google Cloud OAuth client.

## Perubahan di branch ini

- `src/lib/hosts.ts`: `safeRedirectTarget()` menolak target redirect yang kembali ke host yang sama atau ke landing host, sehingga salah konfigurasi host tidak bisa membuat loop redirect 307.
- `src/proxy.ts`: redirect dari landing host memakai `safeRedirectTarget()`; bila target tidak aman, request dilayani di host saat ini (tanpa loop).
- `tests/hosts.test.ts`, `tests/auth.test.ts`: test loop redirect, callback OAuth di belakang proxy `www.sebut.id`, cookie `Secure/HttpOnly/SameSite=Lax`, `AUTH_COOKIE_DOMAIN=.sebut.id`, redirect setelah login (`/kasir`), dan logout.
- `.env.example`: dokumentasi dua opsi env production.

## Opsi env production

### Opsi A — cepat, tanpa DNS baru: app di `www.sebut.id`, landing di `sebut.id`

Vercel project `frontend` (Production):

| Env | Nilai |
| --- | --- |
| `NEXT_PUBLIC_APP_HOST` | `www.sebut.id` (ganti dari `petung-ai.vercel.app`) |
| `NEXT_PUBLIC_LANDING_HOST` | `sebut.id` (tambahkan; default lama `sebut.id,www.sebut.id`) |
| `NEXT_PUBLIC_LANDING_URL` | `https://sebut.id` (opsional, default sudah ini) |
| `NEXT_PUBLIC_APP_URL` | kosongkan/tidak dipakai |
| `NEXT_PUBLIC_DASHBOARD_HOST` | biarkan nilai yang sekarang (dashboard terpisah) |
| `GOOGLE_REDIRECT_URI` | kosongkan; otomatis `https://www.sebut.id/api/auth/google/callback` |
| `AUTH_COOKIE_DOMAIN` | kosongkan (cookie host-only `www.sebut.id`), atau `.sebut.id` bila ingin sesi dibagi ke dashboard nanti |

Langkah Vercel:
1. Project `frontend` -> Settings -> Domains: pada `sebut.id`, matikan redirect 308 ke `www.sebut.id` sehingga `sebut.id` melayani landing langsung. `www.sebut.id` tetap domain utama app.
2. Ubah env Production di atas lalu redeploy production (env `NEXT_PUBLIC_*` di-inline saat build, jadi wajib redeploy).
3. Google Cloud Console (wajib dicek owner; jangan diubah tanpa izin): OAuth 2.0 Client ID -> Authorized redirect URIs harus memuat `https://www.sebut.id/api/auth/google/callback` (dan `https://www.sebut.id/api/auth/google` bukan URI callback). Bila belum ada, BERHENTI dan lapor Mandor/owner; tanpa itu Google mengembalikan `redirect_uri_mismatch`.

### Opsi B — arsitektur default kode (perlu DNS)

Vercel: tambahkan domain `app.sebut.id` dan `dashboard.sebut.id` ke project `frontend`; di Masterweb buat record DNS sesuai petunjuk Vercel (biasanya `A app -> 76.76.21.21` / `CNAME app -> cname.vercel-dns.com`, dan sama untuk `dashboard`). Env Production:

- `NEXT_PUBLIC_APP_HOST=app.sebut.id`
- `NEXT_PUBLIC_DASHBOARD_HOST=dashboard.sebut.id`
- `NEXT_PUBLIC_LANDING_HOST=sebut.id,www.sebut.id` (default, boleh dihapus)
- `GOOGLE_REDIRECT_URI=` (otomatis `https://app.sebut.id/api/auth/google/callback`)
- `AUTH_COOKIE_DOMAIN=.sebut.id` bila sesi ingin dibagi app + dashboard
- Google Cloud: Authorized redirect URI `https://app.sebut.id/api/auth/google/callback`.

## Verifikasi setelah deploy (dari luar)

```bash
# landing di sebut.id, tautan app menuju host app yang benar
curl -sI https://sebut.id/ | grep -i '^HTTP'
curl -s https://sebut.id/ | grep -o 'https://[a-z.]*sebut[^" ]*' | sort -u | head
# login harus 200 (bukan 307 ke petung-ai.vercel.app)
curl -sI https://www.sebut.id/login | grep -iE '^HTTP|^location'
# callback redirect URI di auth URL harus host app
curl -sI 'https://www.sebut.id/api/auth/google?next=%2Fkasir' | grep -i '^location'
# tidak ada loop
curl -sIL --max-redirs 5 https://www.sebut.id/login | grep -iE '^HTTP|^location'
```

Manual: buka `https://www.sebut.id/login` di browser -> Masuk dengan Google -> setujui -> harus kembali ke `https://www.sebut.id/kasir` (atau `next`), cookie `petung_session` HttpOnly/Secure/Lax, lalu buka `/owner`, `/dashboard`, `/settings`; refresh tetap login; logout mengembalikan ke `/login`. Bila dashboard host terpisah, login dashboard terpisah kecuali `AUTH_COOKIE_DOMAIN` diisi.

## Rollback

- Vercel: Deployments -> pilih deployment production sebelumnya (`frontend-e4eslrfu8...` / deployment 23 Des) -> Promote to Production; atau kembalikan env `NEXT_PUBLIC_APP_HOST` ke nilai sebelumnya dan hapus `NEXT_PUBLIC_LANDING_HOST`, lalu redeploy.
- Vercel domain: bila Opsi A, aktifkan kembali redirect `sebut.id` -> `www.sebut.id`.
- Google Cloud: tidak perlu diubah untuk rollback; hapus URI callback baru hanya bila owner mau.
- Kode: branch ini hanya menyentuh proxy/hosts/test/dokumentasi tanpa perubahan database; rollback kode cukup merge revert commit atau deploy commit `4a5af65`.
