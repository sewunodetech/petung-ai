# Paket rilis pemisahan data per toko (`tenancy_v1`)

Status: **belum dijalankan di production**; menunggu izin owner. Branch: `feat/store-isolation` (commit `f4667d8`, `e4b13ea`).

## 1. Backup sebelum migrasi

Migrasi hanya menambah tabel/kolom/indeks, tetapi backup wajib sebelum deploy:

- Turso remote: `turso db dump <nama-db> > backup-sebut-$(date +%Y%m%d-%H%M%S).sql` (atau tombol backup/point-in-time restore di dashboard Turso). Simpan di luar repo, jangan commit (berisi data pelanggan).
- libSQL lokal/VPS: hentikan service `petung-libsql` sementara, salin seluruh `.local/libsql/data/` (termasuk WAL) ke folder backup, lalu hidupkan lagi.
- Cek ukuran file backup > 0 dan bisa di-restore ke database uji sebelum lanjut.

## 2. Uji migrasi di salinan lokal

Sudah dibuktikan oleh `frontend/tests/tenancy-migration.test.ts` (dibuat dengan data legacy sintetis: 12 transaksi, menu, profil, voice event, user/session):

- `migrateTenancyV1` dijalankan dua kali -> penanda `tenancy_v1` tetap 1 baris (aman diulang).
- Semua baris lama tetap utuh, `store_id=''`/`user_id=''`, tidak ditebak pemiliknya; tabel lama `menu_items`, `settings.store_profile`, `users`, `sessions` tidak berubah.
- Kode lama masih jalan setelah migrasi: INSERT transaksi/menu/voice tanpa kolom baru berhasil (default `''`), SELECT lama tetap membaca data.
- Rollback SQL menghapus tabel/indeks baru dan penanda, data lama tetap utuh; migrasi bisa diterapkan ulang sesudah rollback.
- Semua test isolasi (`tests/isolation.test.ts`) lulus di database lokal.

## 3. Langkah deploy (setelah izin owner)

1. Backup (bagian 1).
2. Deploy kode `main` yang sudah memuat `feat/store-isolation` (setelah merge). Migrasi berjalan lazy pada request API pertama (`resolveStoreContext` -> `migrateTenancyV1`), di dalam transaksi SQL.
3. Selama proses, instance lama yang masih melayani request tetap memakai tabel lama dan tidak error karena kolom baru punya DEFAULT `''` serta tabel baru terpisah. Jangan jalankan migrasi manual terpisah dari deploy.
4. Minta semua pengguna menutup tab lama dan login ulang bila perlu; tidak ada baris yang dihapus.

## 3b. Dua jalur untuk data lama (pilih setelah keputusan owner)

Default setelah migrasi: **128 transaksi lama, menu, profil, dan voice event lama tetap tersembunyi** (`store_id=''`) dan tidak terlihat akun mana pun.

Jalur pindah (opsional, hanya setelah izin owner): `frontend/scripts/legacy-transfer.mjs` memindahkan baris lama ke toko SATU akun owner yang sudah pernah membuka aplikasi (tokonya sudah ada). Skrip:
- default dry-run (hanya angka); `--email <email-owner> --apply` untuk memindahkan; `--rollback --apply` untuk membatalkan persis seperti semula;
- semua perubahan dalam satu transaksi SQL dan dicatat di tabel `legacy_transfer_log`;
- transaksi & voice event lama diberi `store_id`/`user_id` owner; profil lama disalin hanya bila owner belum punya profil; item menu lama ditambahkan ke menu owner hanya yang belum ada (menu owner yang sudah ada tidak ditimpa);
- rollback mengembalikan baris lama ke `store_id=''` dan menghapus hanya item menu/profil yang disisipkan skrip; data baru milik owner tidak tersentuh.

Contoh (jangan jalankan di production tanpa izin):

```bash
node --env-file=.env scripts/legacy-transfer.mjs --email <email-owner>            # dry-run
node --env-file=.env scripts/legacy-transfer.mjs --email <email-owner> --apply    # pindah
node --env-file=.env scripts/legacy-transfer.mjs --rollback --apply               # batal
```

Test lokal: `frontend/tests/legacy-transfer.test.ts` (dry-run, apply idempoten, rollback exact).

## 4. Cek sesudah migrasi

Jalankan read-only (hanya angka) dengan env production:

```bash
node --env-file=.env scripts/legacy-counts.mjs
```

Bandingkan dengan hasil sebelum migrasi (angka produksi 27 Des 2026: users 4, sessions 6, transaksi 128 — 2 Des 2024, 2 Nov 2026, 124 Des 2026; menu_items 17; store_profile 1; voice_events 9; semuanya legacy):

- `transactionsTotal` tetap 128, `legacyTransactionsUnowned` 128, rincian per bulan sama.
- `legacyMenuItemsGlobal` 17, `legacySettingsProfile` 1, `legacyVoiceEventsUnowned` 9.
- `stores`, `storeProfiles`, `storeMenuItems` boleh 0 atau bertambah setelah akun login memakai API baru.
- Smoke API dengan akun uji / akun owner: login Google -> `/api/v1/menu` (menu default baru), `GET /api/v1/settings/profile` milik sendiri, buat transaksi, lalu akun lain tidak melihatnya (test lokal `isolation.test.ts`).
- Cek landing `https://www.sebut.id/` tetap 200 dan halaman app tetap normal.

## 5. Cara kembali (rollback)

1. Rollback kode ke deployment sebelumnya (data isolation belum pernah online; deployment sebelum merge). Kode lama mengabaikan tabel/kolom baru.
2. Bila perlu bersihkan schema baru, jalankan SQL di `docs/tenancy-v1.md` bagian Rollback (drop `store_*`, indeks baru, hapus penanda `tenancy_v1`; data legacy tidak disentuh).
3. Bila data baru sudah terlanjur ada dan ingin dikembalikan utuh, restore backup bagian 1 ke database (setelah menghentikan traffic) lalu deploy kode lama.
4. Verifikasi `scripts/legacy-counts.mjs` kembali ke angka legacy.

Catatan: rollback menghapus data yang dibuat di tabel `store_*` setelah migrasi; data legacy di `transactions`, `menu_items`, `settings`, `voice_events` tetap aman.
