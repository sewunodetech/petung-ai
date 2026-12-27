# Isolasi data per toko (`tenancy_v1`)

Branch `feat/store-isolation` menambahkan kepemilikan data per akun yang ditentukan **di server dari sesi** (`resolveStoreContext` di `src/lib/server/tenancy.ts`), bukan dari input klien (`storeId` query diabaikan).

## Sebelum perbaikan (uji dua akun lokal)

Dengan file libSQL lokal dan dua akun Google uji (A dan B), sebelum perubahan ini akun B bisa melihat dan mengubah menu, profil, transaksi, dan ringkasan akun A, bahkan menghapus transaksi A. Semua query memakai satu toko global.

## Setelah perbaikan

- Setiap akun punya satu baris `stores` (id deterministik dari `google:<sub>`, `user_id` pemilik) yang dibuat lazy saat pertama memakai API.
- Menu disimpan di `store_menu_items` (PK `(store_id, id)`, ada `user_id` pencatat), profil di `store_profiles` (`store_id`, `user_id`), transaksi di `transactions` ditambah kolom `store_id` dan `user_id`, riwayat suara di `voice_events` ditambah `store_id` dan `user_id` (kunci perangkat di-hash bersama store+user).
- Semua SELECT/UPDATE/DELETE/INSERT transaksi, ringkasan, menu, profil, toko, riwayat suara, dan konteks LLM disaring dengan `store_id` dari sesi. `PATCH/DELETE` transaksi milik toko lain mengembalikan 404.
- Idempotensi batch suara memakai hash `store_id + batchId`; indeks unik batch dipindah ke `(store_id, batch_id)` agar dua akun boleh memakai `batchId` yang sama tanpa saling menimpa.
- Test isolasi: `frontend/tests/isolation.test.ts` mencakup semua endpoint data (401 tanpa sesi, toko, menu, profil, transaksi GET/POST/PATCH/DELETE, ringkasan, owner batch, parse order LLM, voice-events GET/POST/PATCH/DELETE, transcribe GET/POST, baris legacy).

## Data lama (legacy)

- `transactions` dan `voice_events` lama mendapat `store_id=''` dan `user_id=''`; tidak ada pemilik yang ditebak.
- Tabel lama `menu_items`, baris lama `settings.key='store_profile'`, dan tabel `users/sessions` tidak diubah.
- Baris legacy tidak terlihat oleh akun mana pun karena semua query memfilter `store_id = <store sesi>`.
- Laporan jumlah baris/akun tanpa isi: `node --env-file=.env.local scripts/legacy-counts.mjs` (read-only, hanya angka; jangan jalankan ke produksi tanpa izin owner/Mandor).

## Rollback

Migrasi berjalan lazy saat request API pertama (`migrateTenancyV1`), hanya menambah tabel/kolom/indeks dan tidak pernah menulis ulang baris lama. Untuk rollback:

1. Deploy kembali kode sebelum branch ini (kode lama mengabaikan tabel/kolom baru).
2. Backup database terlebih dahulu bila perlu; lalu jalankan SQL rollback (lewat Turso shell/script):

```sql
DROP TABLE IF EXISTS store_menu_items;
DROP TABLE IF EXISTS store_profiles;
DROP TABLE IF EXISTS stores;
DROP INDEX IF EXISTS transactions_store_at;
DROP INDEX IF EXISTS transactions_store_batch_id;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_batch_id ON transactions(batch_id) WHERE batch_id <> '';
DROP INDEX IF EXISTS voice_events_store;
DELETE FROM migrations WHERE name = 'tenancy_v1';
-- Opsional bila SQLite mendukung DROP COLUMN dan kolom ingin dibersihkan:
-- ALTER TABLE transactions DROP COLUMN store_id;
-- ALTER TABLE transactions DROP COLUMN user_id;
-- ALTER TABLE voice_events DROP COLUMN store_id;
-- ALTER TABLE voice_events DROP COLUMN user_id;
```

Rollback menghapus data baru di tabel store_* (menu/profil/toko per akun); data legacy di `transactions`, `menu_items`, `settings`, `voice_events` tetap utuh. Jangan jalankan rollback di produksi tanpa izin.
