# Perbaikan kecepatan Sebut AI (29 Des 2026)

## Lokasi database dan wilayah fungsi
- Production memakai server libSQL self-hosted (`sqld` 0.24.32) di balik Cloudflare Tunnel, bukan database di Amerika. Zona waktu server UTC+8 sepanjang tahun (Asia Tenggara, WITA/Singapura/Malaysia), tanpa DST. Kredensial tidak ditampilkan.
- Vercel project `frontend` sebelumnya berjalan di fungsi `iad1` (Washington), sedangkan edge request masuk `sin1` (Singapura). Karena database di Asia, fungsi dipindah ke `sin1` lewat `frontend/vercel.json` (`regions: ["sin1"]`). Database tidak dipindah.

## Perubahan yang disiapkan
1. **Landing statis/ISR**: `src/app/(site)/landing/page.tsx` memakai `export const revalidate = 60` (bukan `force-dynamic`). Respons `/` dan `/landing` menjadi `Cache-Control: s-maxage=60, stale-while-revalidate=...` dan bisa HIT di CDN; pengalihan www ke app tetap di middleware.
2. **Cache privat untuk halaman pengguna**: `src/proxy.ts` memberi `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate` untuk halaman app, login, admin, dashboard, dan redirect; `/landing`, manifest, service worker tetap publik. `next.config.ts` memberi header `private, no-store` untuk `/api/*` dan cache immutable untuk aset gambar baru. Semua handler API yang berisi data pengguna sudah memakai `no-store`/`private`.
3. **Gambar landing**: variasi AVIF dan WebP lebar 264, 334, 390 px di `public/landing/screens/opt/`; `VoiceDemoCard` dan tiga gambar di bawah lipatan memakai `<picture>` dengan `srcset`/`sizes`; gambar bawah memakai `loading="lazy" decoding="async"`. PNG asli tidak dihapus dan tetap menjadi fallback.
4. **Database/query**:
   - `getAccessState` menggabungkan cek exempt, store_access, dan grant aktif menjadi satu query.
   - `getAccountOverview` menjalankan access, status pembayaran admin, referral, dan redemption secara paralel; `getReferralSummary` menjalankan query referral dan setting reward paralel setelah profil.
   - Route `/api/v1/transcribe` hanya memakai satu lookup sesi (tidak lagi dua kali lewat `resolveStoreContext`); ditambah helper `storeContextForUserId`.
   - `hydrateProfileFromServer` berbagi satu request profil untuk Header/Onboarding/Settings sehingga tidak ada request ganda saat storage baru.
5. **Indeks tambahan** lewat migrasi aditif `performance_v1`: `stores(user_id, created_at, id)`, `store_menu_items(store_id, position, id)`, `transactions(store_id, at_utc DESC, created_at DESC, id)`, `access_grants(store_id, status, created_at DESC)`, dan `voice_events(store_id, user_id, device, seq DESC)` jika tabel voice_events ada. Indeks lama tidak dihapus.

## Angka sebelum dan sesudah
### Produksi dari luar (sebelum rilis)
Median 5 kali dari luar, deploy lama:
- `www.sebut.id/`: TTFB 802 ms, total 1617 ms, `x-vercel-cache: MISS`, `cache-control: private, no-store`, `x-vercel-id: sin1::iad1`.
- `www.sebut.id/landing`: TTFB 806 ms, total 2115 ms, MISS.
- `app.sebut.id/login`: TTFB 585 ms, total 607 ms.
- `app.sebut.id/api/healthz`: 407 ms; `www.sebut.id/api/healthz`: 977 ms.
- Gambar landing PNG: 4 berkas total 515.946 byte.

### Lokal dengan simulasi latensi database 50 ms per round trip (server + DB)
| Endpoint | Sebelum: query / total | Sesudah: query / total |
| --- | --- | --- |
| `GET /api/v1/access` | 11 / 601,1 ms | 9 / 281,4 ms |
| `GET /api/v1/settings/profile` | 2 / 105,8 ms | 2 / 108,6 ms |
| `GET /api/v1/menu` (dingin) | 5 / 267,9 ms | 3 / 168,0 ms |
| `GET /api/v1/menu` (cache 30 dtk) | 4 / 211,0 ms | 2 / 106,3 ms |
| `GET /api/v1/summary?range=daily` | 5 / 275,1 ms | 3 / 162,2 ms |
| `GET /api/v1/transactions?limit=50` | 5 / 280,2 ms | 3 / 168,9 ms |
| `GET /api/v1/stores` | 5 / 266,0 ms | 3 / 162,4 ms |
| `POST /api/v1/transactions` | 6 / 342,4 ms | 4 / 236,5 ms |

Catatan: angka lokal memakai database file dan latensi buatan 50 ms per panggilan DB untuk menggambarkan round trip remote; bukan angka produksi.

### Alur catat suara sampai hasil (lokal, akun uji)
- Mock layanan AI (delay tetap) untuk membandingkan jumlah query: `POST /api/v1/transcribe` 6 -> 3 panggilan DB; `POST /api/v1/orders/parse` 6 -> 4; `POST /api/v1/transactions` 6 -> 4.
- Panggilan AI nyata dari akun uji lokal:
  - Transcribe: total HTTP 864,8 ms; layanan AI Groq `upstreamMs` 854 ms; waktu DB 1,36 ms; parsing/overhead server sekitar 10 ms. (`fetch` header terukur 733 ms, body/JSON provider menambah sisanya.)
  - Parse order via LLM (fallback saat lokal parser perlu AI): total 923,1 ms; layanan LLM 910,4 ms; DB 0,78 ms; server sekitar 12 ms.
  - Simpan transaksi: sekitar 8 ms total; DB 3,1 ms; 4 panggilan DB.
- Artinya STT dan LLM tetap mendominasi waktu alur suara; perbaikan query mengurangi panggilan DB sebelum AI dan membuat endpoint halaman lebih ringan.

### Setelah lokal (header & aset)
- `/` dan `/landing`: `Cache-Control: s-maxage=60, stale-while-revalidate=...`, `x-nextjs-cache: HIT` setelah render pertama.
- `/api/healthz`: `Cache-Control: private, no-store, max-age=0, must-revalidate`; halaman `/login`, `/kasir` dengan cookie: `private, no-cache, no-store, max-age=0, must-revalidate`; manifest/service worker tidak diberi header privat.
- Gambar: total PNG 515.946 byte menjadi 91.738 byte WebP 390 px (hemat 82,2%) atau 63.892 byte AVIF 390 px (hemat 87,6%); varian 264/334 px lebih kecil lagi.

## Risiko
- Pindah fungsi ke `sin1` mengubah lokasi eksekusi server; database tetap di tempat. Risiko utama adalah ketergantungan pada tunnel/server self-hosted yang sudah ada; rollback cukup kembali ke deployment sebelumnya.
- Landing ISR 60 detik: perubahan lama uji coba voucher di admin bisa terlihat di landing paling lambat sekitar 60 detik. Jika DB tidak tersedia saat build, angka uji coba memakai teks umum lalu terisi saat revalidasi.
- Indeks baru menambah sedikit biaya tulis dan ukuran database; tidak ada data yang diubah atau dihapus. Migrasi idempoten dan aman untuk kode lama.
- `/api/*` diberi header privat/no-store; endpoint publik yang membutuhkan cache (tidak ada data pengguna) tidak ada di aplikasi ini.
- Perubahan gambar mempertahankan PNG asli sebagai fallback; browser lama tetap memuat PNG.

## Rollback
- Deployment sebelumnya (sebelum rilis kecepatan): `dpl_94pLGGmwrJhbjsQCAdkFg5mMUBDx` / `frontend-nf7j5wbjl-artomilys-projects.vercel.app`. Promote deployment itu di Vercel untuk rollback kode; perubahan `vercel.json`, proxy, ISR, dan gambar ikut kembali.
- Backup database sebelum migrasi indeks: `~/Downloads/mandor/sebut-ai/backup/sebut-prod-pre-perf-20261228-175420.sql` (458.174 byte, sha256 `5ffba4ee3e5321cc34cd04137ebb1b1e6f9b518c93beeeb641fbec4fc5ff4b85`, 35 tabel, integrity ok, 128 transaksi/17 menu/5 user/7 sesi).
- Migrasi `performance_v1` hanya menambah indeks; rollback kode tidak perlu menghapus indeks. Jika ingin pemulihan penuh, pulihkan backup setelah menghentikan traffic.
- Uji migrasi pada salinan backup: semua jumlah tabel sama (hanya baris `migrations` bertambah 1), indeks baru ada, indeks lama tetap ada.
