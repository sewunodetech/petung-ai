# Panduan agen Petung AI

## Aturan dokumentasi database

- Wajib memperbarui `AGENTS.md` ini dalam perubahan yang sama setiap kali mengubah database, termasuk tabel, kolom, tipe data, constraint, indeks, relasi, struktur JSON, seed, migrasi, atau cara koneksi dan penyimpanan database.
- Cocokkan dokumentasi dengan kode inisialisasi schema dan perilaku baca-tulis yang terbaru. Jelaskan dampak terhadap data lama dan perbedaan implementasi Next.js serta Go jika relevan.
- Saat menambah atau menghapus tabel, perbarui daftar tabel dan penjelasan penggunaannya di bawah. Saat mengubah field, perbarui tipe, arti, serta aturan validasinya.
- Dokumentasikan nama environment variable dan lokasi file konfigurasi. Simpan nilai token, private key, dan kredensial dalam file lokal yang diabaikan Git atau environment server.

## Sumber schema dan akses data

| Implementasi | Sumber |
| --- | --- |
| Inisialisasi database Next.js | [frontend/src/lib/server/db.ts](frontend/src/lib/server/db.ts) |
| Autentikasi Google & sesi | [frontend/src/lib/server/auth.ts](frontend/src/lib/server/auth.ts) |
| Isolasi data per toko (`tenancy_v1`) | [frontend/src/lib/server/tenancy.ts](frontend/src/lib/server/tenancy.ts), [frontend/src/lib/server/migrations/tenancy-v1.ts](frontend/src/lib/server/migrations/tenancy-v1.ts) |
| Growth: voucher, referral, akses, support | [frontend/src/lib/server/migrations/growth-v1.ts](frontend/src/lib/server/migrations/growth-v1.ts), [frontend/src/lib/server/growth/](frontend/src/lib/server/growth/) |
| Admin internal | [frontend/src/lib/server/admin/](frontend/src/lib/server/admin/), [frontend/src/app/admin/](frontend/src/app/admin/) |
| Transaksi dan ringkasan Next.js | [frontend/src/lib/server/store.ts](frontend/src/lib/server/store.ts) |
| Menu dari database | [frontend/src/lib/server/menu.ts](frontend/src/lib/server/menu.ts) |
| Validasi transaksi dan item | [frontend/src/lib/server/validation.ts](frontend/src/lib/server/validation.ts) |
| Kontrak tipe API | [frontend/src/lib/api/types.ts](frontend/src/lib/api/types.ts) |
| Pengelolaan server libSQL lokal | [infra/libsql/README.md](infra/libsql/README.md) |

Next.js memakai `@libsql/client` dengan `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` pada server. Development dan deployment memakai database remote melalui `https://` atau `libsql://`. Tes dapat memakai URL `file:` ketika `NODE_ENV=test`.

Server libSQL pada laptop mendengarkan di `127.0.0.1:8082`, menyimpan data persisten di `.local/libsql/data/`, dan memakai autentikasi JWT. Konfigurasi client lokal tersedia di `.local/libsql/client.env`. Direktori `.local/` diabaikan Git.

## Tabel database Next.js

### `transactions`

Menyimpan satu baris per transaksi. Semua kolom selain primary key memiliki constraint SQL `NOT NULL`. Field teks opsional dari API disimpan sebagai string kosong.

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | ID server, 32 karakter heksadesimal: acak untuk transaksi biasa; 32 karakter awal SHA-256 `batchId` untuk batch agar POST ulang idempoten. |
| `type` | `TEXT` | `sale`, `staff_meal`, `belanja_modal`, atau `operasional`, dibatasi oleh SQL CHECK. |
| `at` | `TEXT` | Waktu transaksi ISO 8601 sesuai input yang divalidasi. |
| `created_at` | `TEXT` | Waktu pencatatan transaksi oleh server dalam ISO 8601 UTC, dikembalikan API sebagai `createdAt` dan dipertahankan saat PATCH. SQL memakai `NOT NULL DEFAULT ''`. |
| `at_utc` | `TEXT` | Waktu UTC dengan sembilan digit pecahan detik untuk pengurutan dan filter. |
| `items` | `TEXT` | Array JSON valid, dibatasi oleh SQL CHECK. Struktur item dijelaskan di bawah. |
| `total` | `INTEGER` | Total rupiah yang dihitung server dari item. SQL CHECK membatasi nilai minimal nol. |
| `source` | `TEXT` | `kasir`, `voice`, `receipt`, atau `manual`, dibatasi oleh SQL CHECK. |
| `note` | `TEXT` | Catatan opsional. |
| `transcript` | `TEXT` | Teks hasil transkripsi opsional. |
| `payment_method` | `TEXT` | Metode pembayaran. API menerima string kosong, `tunai`, atau `qris`, dengan nama field `paymentMethod`. |
| `review_status` | `TEXT` | API `reviewStatus`: kosong, `pending`, `confirmed`, atau `discarded`; SQL `NOT NULL DEFAULT ''`, enum divalidasi aplikasi. |
| `unmatched` | `TEXT` | Array JSON kata/item belum dikenali; API maksimal 100 string, masing-masing maksimal 1000 karakter. SQL `NOT NULL DEFAULT '[]'`. |
| `is_demo` | `INTEGER` | API `isDemo` boolean, disimpan 0/1; SQL `NOT NULL DEFAULT 0`. |
| `batch_id` | `TEXT` | API `batchId`, maksimal 100 karakter, kosong untuk transaksi biasa; SQL `NOT NULL DEFAULT ''`. |
| `batch_summary` | `TEXT` | API `batchSummary`, ringkasan batch maksimal 1000 karakter; SQL `NOT NULL DEFAULT ''`. |
| `catalog` | `TEXT` | Snapshot array JSON menu aktif untuk transaksi `voice`, `kasir`, atau `manual`; SQL `NOT NULL DEFAULT '[]'`. API menerima 1–200 menu aktif bila field dikirim. |

Indeks unik parsial `transactions_batch_id(batch_id) WHERE batch_id <> ''` mencegah duplikasi batch. Indeks transaksi yang tersedia adalah `transactions_at(at_utc)` dan `transactions_type_at(type, at_utc)`. Filter `from` inklusif dan `to` eksklusif. Filter `type` menerima satu tipe, atau `types` menerima daftar tipe dipisahkan koma. Keduanya dipakai bergantian. Parameter `limit` menerima integer 1–5000 dan diterapkan di SQL sebelum pemeriksaan batas ukuran respons 2 MiB. Tanpa `limit`, batas 5000 baris tetap berlaku. Daftar diurutkan berdasarkan `at_utc DESC,created_at DESC,id`.

Hands-Free menyimpan hasil otomatis dan pilihan manual melalui `POST /api/v1/owner/batches`. Body berisi `batchId` induk (teks tidak kosong, maksimal 97 byte UTF-8), `at`, `transcript`, satu snapshot `catalog`, serta `entries` berisi 1–10 transaksi `sale` atau `staff_meal` berstatus `pending` atau `confirmed`. Next.js memvalidasi semua entri lalu memeriksa ID dan menyimpan seluruh baris dalam satu transaksi SQL. Baris pertama memakai ID batch induk, sisanya mendapat akhiran `-2` sampai `-10`. Jika ID induk atau salah satu ID berakhiran `-1` hingga `-10` sudah ada, server mengembalikan baris yang tersimpan tanpa menulis ulang, termasuk untuk format lama yang dimulai dari `-1`. Batch lama yang terlanjur tersimpan sebagian perlu dicek manual. Tidak ada migrasi atau perubahan schema. Go tidak terlibat dalam penyimpanan.

Setiap objek dalam `items` memiliki struktur berikut. Validasi aplikasi membatasi satu transaksi menjadi 1–100 item.

| Field JSON | Tipe | Arti |
| --- | --- | --- |
| `menuId` | `string`, opsional | Referensi logis ke `menu_items.id` untuk item menu. |
| `name` | `string` | Nama item yang disimpan pada transaksi. |
| `qty` | `number` | Jumlah positif, dapat berupa pecahan. |
| `unit` | `string`, opsional | Satuan seperti `kg`, `ikat`, atau `porsi`. |
| `price` | `integer` | Harga satuan dalam rupiah. |

Saat transaksi dibuat atau item diganti, nama dan harga item ber-`menuId` diambil dari menu terbaru (termasuk item yang baru diarsipkan agar transaksi lama/keranjang aktif tetap bisa disimpan). Untuk transaksi dengan snapshot `catalog`, nama/harga berasal dari snapshot tersebut. Setiap menu snapshot memiliki `id` unik (maksimal 100 karakter), `name` (maksimal 200), `price` integer 0–1.000.000.000, kategori menu yang valid, maksimal 50 alias nonkosong (masing-masing maksimal 100 karakter), serta `active: true`; menu nonaktif/terarsip ditolak pada snapshot. Perubahan metadata transaksi mempertahankan item dan harga historis. Server menghitung ulang `total` dengan membulatkan jumlah `qty × price` ke rupiah integer. Ringkasan memakai WIB, rumus `profit = revenue - belanjaModal - operasional`, serta mengembalikan `totals.paymentBreakdown` (`tunai`, `qris`, `other`). `staff_meal` masuk biaya operasional.

### `voice_events`

[voice-events.ts](frontend/src/lib/server/voice-events.ts) membuat tabel dan indeks dengan `IF NOT EXISTS` saat API pertama diakses, termasuk pada database lama dengan `schema_ready_v1`. Tidak ada impor riwayat lama atau perubahan transaksi. Next.js memakai koneksi yang sama melalui `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` di environment server atau `frontend/.env`. CLI Turso di Windows berjalan lewat WSL Ubuntu, bersifat opsional dan terpisah dari token database aplikasi. Go tidak membaca atau menyimpan riwayat.

| Kolom | Tipe SQLite | Arti dan validasi |
| --- | --- | --- |
| `seq` | INTEGER PRIMARY KEY AUTOINCREMENT | Kursor halaman, terbaru dahulu. |
| `device` | TEXT NOT NULL | SHA-256 dari kunci acak browser 256 bit (header `X-Voice-Key` berisi 64 digit heksadesimal kecil). |
| `id` | TEXT NOT NULL | ID klip atau batch, 8–90 karakter alfanumerik ASCII, tanda hubung atau garis bawah. Unik bersama `device`. |
| `created_at` | INTEGER NOT NULL | Waktu server dalam milidetik Unix, tetap saat dikoreksi. |
| `stage` | TEXT NOT NULL | SQL CHECK `stt` untuk klip atau `batch` untuk keputusan pesanan. |
| `status` | TEXT NOT NULL | SQL CHECK `transcribed`, `filtered`, `ignored`, `failed`, `pending`, `confirmed`, atau `duplicate`. Status saat diproses, bukan status pembayaran terkini. |
| `payload` | TEXT NOT NULL | SQL CHECK objek JSON. String `raw` sebelum filter dan `transcript` setelah filter atau teks batch (maks. 4000 masing-masing), `summary` (1000), `interpretation` (1500), `reason` (160), `provider` (80), `vad` (24), `cut` (kosong, pause, limit, stop). `latencyMs` dan `durationMs` opsional, integer 0–3600000. `clips` berisi maksimal 100 ID klip berurutan. Teks bebas melewati `redactPii`. |
| `correction` | TEXT NOT NULL DEFAULT '' | Teks koreksi manusia yang sudah disamarkan, wajib tidak kosong saat PATCH, maksimal 1500 karakter. |
| `corrected_at` | INTEGER NULL | Waktu server milidetik Unix saat koreksi terakhir. |

Indeks `voice_events_device(device,seq DESC)` dan `voice_events_expiry(created_at)`. Tidak ada foreign key. ID batch terhubung secara logis ke `transactions.batch_id`. Penulisan riwayat berjalan terpisah dari penyimpanan transaksi. POST berulang mempertahankan data awal, kecuali status gagal, diabaikan atau disaring bisa menjadi pending atau confirmed dengan alasan baru saat dipulihkan. PATCH hanya mengubah koreksi. Pemrosesan ulang memakai ID yang sama dan meminta tinjauan sebelum dihitung.

Riwayat opsional di layar Catat, nonaktif secara default. `petung.voice.history.enabled.v1` dan `petung.voice.history.key.v1` di localStorage menyimpan pilihan dan kunci akses browser. Kunci ini memberi akses ke seluruh riwayat perangkat di origin tersebut dan tidak menggantikan autentikasi pengguna. Jangan mencatat header atau menyimpan audio. `/api/v1/voice-events` membatasi akses per kunci. GET memakai `before` eksklusif, 20 entri per halaman. GET dan POST memangkas entri berusia minimal tujuh hari di semua perangkat saat ada akses berikutnya. DELETE menghapus riwayat perangkat tanpa menghapus transaksi. Tidak ada pelatihan otomatis. Data transaksi, antrean dan log debug lokal memiliki siklus penyimpanan tersendiri.

Saat riwayat aktif, klip Hands-Free menyertakan nama model Whisper bila diketahui pada `provider`. Ketika sesi VAD dihentikan, jumlah bunyi singkat yang dibuang dicatat sebagai satu ringkasan `stage=stt`, `status=filtered`, `provider=VAD` tanpa teks ucapan. Pemrosesan ulang dari riwayat dibatasi ke hari usaha aktif. Koreksi teks tetap tersedia untuk hari sebelumnya.

### `menu_items`

Menyimpan menu yang dibaca API dan parser pesanan. Seluruh kolom selain primary key memiliki constraint SQL `NOT NULL`.

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | ID menu yang digunakan sebagai `menuId` pada item transaksi. |
| `name` | `TEXT` | Nama menu. |
| `price` | `INTEGER` | Harga satuan rupiah, SQL CHECK membatasi 0–1.000.000.000. |
| `category` | `TEXT` | `nasi`, `lauk`, `sayur`, `minuman`, atau `tambahan`, dibatasi oleh SQL CHECK. |
| `aliases` | `TEXT` | Array JSON valid berisi alias nama untuk pencocokan ucapan. |
| `position` | `INTEGER` | Urutan tampil. Pembacaan menu memakai `ORDER BY position,id`. |
| `active` | `INTEGER` | Status aktif menu (`1` aktif, `0` diarsipkan); SQL `NOT NULL DEFAULT 1`. |
| `archived_at` | `TEXT` | Timestamp ISO 8601 opsional saat menu diarsipkan; SQL `NOT NULL DEFAULT ''`. |

Seed awal berasal dari `SEED_MENU` di [frontend/src/lib/menu.ts](frontend/src/lib/menu.ts) dan dimasukkan sekali dengan penanda `menu_seed_v1`. Setelah penanda tersimpan, startup mempertahankan perubahan menu yang sudah dibuat di database. `GET /api/v1/menu` mengembalikan menu aktif (tambahkan `?includeArchived=1` untuk seluruh menu), sedangkan `PUT /api/v1/menu` mengganti/menyinkronkan katalog (`1..200` item, boleh `active: false` dan `price >= 0`) dalam transaksi SQL lalu langsung menyegarkan cache. Pembacaan menu memiliki cache 30 detik per instance dan berbagi satu query untuk pemuatan bersamaan. Kasir, Catat, dan Pengaturan menghidrasi katalog dari database; perubahan di Pengaturan otomatis disinkronkan ke `menu_items`. Perubahan langsung di database terlihat pada parsing setelah cache diperbarui, sedangkan validasi checkout dan penggantian item meminta menu terbaru. Kegagalan pemuatan dapat dicoba kembali pada request berikutnya.

### `settings`

Key-value pengaturan bersama antar perangkat/host (PWA dan host dashboard memiliki localStorage terpisah). Tabel dibuat lazily oleh [frontend/src/lib/server/profile.ts](frontend/src/lib/server/profile.ts) dengan `CREATE TABLE IF NOT EXISTS` pada pemakaian pertama per instance, terpisah dari penanda `schema_ready_v1`, sehingga database lama tidak perlu migrasi.

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `key` | `TEXT PRIMARY KEY` | Nama pengaturan. Saat ini hanya `store_profile`. |
| `value` | `TEXT` | Objek JSON valid (SQL CHECK `json_type = 'object'`). |
| `updated_at` | `TEXT` | Waktu simpan server ISO 8601 UTC. |

`store_profile` berisi `name` (wajib, maksimal 100 karakter), `openingTime`/`closingTime` (`HH:MM`), `whatsappNumber` (maksimal 30 karakter), `onboardingComplete` (boolean), dan `updatedAt`. Endpoint `GET /api/v1/settings/profile` mengembalikan objek tersebut atau `null`; `PUT` memvalidasi dan menimpanya. Client menyimpan salinan di localStorage `petung.store.profile.v1` lalu menyinkronkan melalui `hydrateProfileFromServer` (server menang bila ada; bila server kosong, profil lokal yang sudah onboarding diunggah).

### `users` dan `sessions`

Menyimpan akun Google dan sesi login server-side untuk Next.js. Kedua tabel serta indeks `sessions_user(user_id)` dan `sessions_expiry(expires_at)` dibuat lazily oleh [frontend/src/lib/server/auth.ts](frontend/src/lib/server/auth.ts) dengan `CREATE TABLE IF NOT EXISTS` pada pemakaian pertama per instance, terpisah dari `schema_ready_v1`, sehingga database lama tidak perlu migrasi dan seluruh data transaksi/menu lama tetap utuh. Go tidak membaca atau menulis tabel ini.

Tabel `users`:

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | ID akun dengan prefiks `google:<sub>` dari subjek OpenID Connect Google. |
| `email` | `TEXT NOT NULL UNIQUE` | Alamat email Google terverifikasi (huruf kecil). |
| `name` | `TEXT NOT NULL DEFAULT ''` | Nama tampilan Google (maksimal 120 karakter). |
| `picture` | `TEXT NOT NULL DEFAULT ''` | URL foto profil HTTPS opsional (maksimal 500 karakter). |
| `created_at` | `TEXT NOT NULL` | Waktu pertama kali login dalam ISO 8601 UTC. |
| `last_login_at` | `TEXT NOT NULL` | Waktu login terakhir dalam ISO 8601 UTC. |

Tabel `sessions`:

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `token_hash` | `TEXT PRIMARY KEY` | SHA-256 heksadesimal dari token acak 256-bit yang disimpan di cookie `HttpOnly` `petung_session`. |
| `user_id` | `TEXT NOT NULL` | Referensi logis ke `users.id` (tanpa foreign key SQL). |
| `expires_at` | `INTEGER NOT NULL` | Waktu kedaluwarsa sesi dalam milidetik Unix (TTL 30 hari). Sesi kedaluwarsa dibersihkan saat login baru atau saat dicek. |
| `created_at` | `TEXT NOT NULL` | Waktu pembuatan sesi dalam ISO 8601 UTC. |

Autentikasi memakai Google OAuth 2.0 Authorization Code + PKCE (`S256`) melalui `/api/auth/google`, `/api/auth/google/callback`, `/api/auth/me`, dan `/api/auth/logout`, dengan cookie `petung_oauth` (10 menit) dan `petung_session` (30 hari, `HttpOnly`, `SameSite=Lax`, `Secure` di HTTPS). Proteksi aktif otomatis ketika `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` terisi di environment server (`frontend/.env.example`): `proxy.ts` mengalihkan semua halaman selain `/login` dan `/landing` ke `/login`, sedangkan `/api/v1/*` (termasuk `/api/v1/transcribe` dan `/api/v1/voice-events`) memverifikasi sesi ke tabel `sessions` dan mengembalikan `401` bila belum login (`/api/healthz` tetap publik). Environment opsional: `GOOGLE_REDIRECT_URI` (override callback URL), `AUTH_ALLOWED_EMAILS` (daftar email Google yang diizinkan dipisahkan koma), dan `AUTH_COOKIE_DOMAIN` (mis. `.petung.id` untuk berbagi sesi antar host PWA dan dashboard). `ALLOWED_LOGIN_EMAILS` adalah allowlist maintenance (wajib, dipisahkan koma): dicek di callback Google dan di setiap `getSessionUser`/`requireSession`; kosong/hilang berarti semua akun ditolak (callback redirect `error=not_allowed`, pesan "Sebut AI sedang diperbaiki, sementara belum bisa dibuka."). Sesi lama akun di luar allowlist diabaikan tanpa menghapus baris `sessions`.

### `stores` (direncanakan, belum aktif)

Model multi-warung disiapkan di [frontend/src/lib/server/migrations/stores-v1.ts](frontend/src/lib/server/migrations/stores-v1.ts) (`migrateStoresV1`, penanda `stores_v1`). Migrasi ini **belum dipanggil** oleh `openDatabase()` dan belum pernah dijalankan di database nyata; jalankan secara sengaja setelah auth dan akses per pengguna tersedia.

| Kolom | Tipe SQLite | Arti dan aturan |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | ID warung. `default` = warung tunggal yang dipakai PWA. Warung baru memakai `w` + 15 karakter heksadesimal. |
| `name` | `TEXT` | Nama warung, SQL CHECK 1–100 karakter. |
| `city` | `TEXT` | Kota opsional (maks. 80 karakter, divalidasi aplikasi), `DEFAULT ''`. |
| `opening_time` / `closing_time` | `TEXT` | Jam `HH:MM`, default `07:00`/`21:00`. |
| `created_at` | `TEXT` | Waktu pembuatan ISO 8601 UTC. |

Migrasi juga menambahkan `store_id TEXT NOT NULL DEFAULT 'default'` ke `transactions` dan `menu_items` beserta indeks `transactions_store_at(store_id, at_utc)` dan `menu_items_store(store_id, position)`, serta mengisi baris `default` dari `settings.store_profile`. Data lama otomatis menjadi milik warung `default`, sehingga PWA tidak berubah.

API: `GET /api/v1/stores` membaca tabel `stores`; selama tabel belum ada, mengembalikan satu warung `default` dari profil toko. `POST /api/v1/stores` dan `PATCH /api/v1/stores/:id` memvalidasi `name`, `city`, `openingTime`, `closingTime` dan mengembalikan 409 bila migrasi belum dijalankan. `GET /api/v1/transactions?storeId=<id>` untuk warung selain `default` mengembalikan `[]` sampai kolom `store_id` aktif. Dashboard web menyimpan warung aktif di localStorage `petung.web.activeStore.v1` (host dashboard saja); PWA tidak memakainya dan selalu membaca `default`. Mode mock menyimpan daftar warung contoh di `petung.mock.stores.v1`.

### `migrations`

| Kolom | Tipe SQLite | Arti |
| --- | --- | --- |
| `name` | `TEXT PRIMARY KEY` | Nama unik pekerjaan inisialisasi atau migrasi yang sudah selesai. |

Penanda `transaction_created_at_v1` digunakan Next.js untuk menambahkan kolom `created_at` pada database lama dan mengisi nilai kosong dari `at`, karena waktu pencatatan historis tidak tersedia. Migrasi berjalan dalam transaksi SQL dan mempertahankan nominal serta tanggal bisnis transaksi. Database baru langsung memiliki kolom tersebut.

Penulis lama yang mengosongkan `created_at` tetap dapat dibaca dengan fallback ke `at`. API menolak `createdAt` kiriman klien.

Foto struk memakai tanggal hasil ekstraksi yang dapat dikoreksi di FE, dengan fallback hari ini di WIB. Nilai `at` disimpan pada pukul 00.00 WIB tanggal pilihan dan dipakai untuk laporan. `created_at` tetap memakai waktu penyimpanan sesungguhnya.

Penanda `menu_seed_v1` digunakan Next.js untuk seed menu. Penanda `schema_ready_v1` disimpan setelah seluruh tabel, seed, dan migrasi awal selesai agar startup/cold-start instance berikutnya cukup 1 query cek versi tanpa mengulang `CREATE TABLE`/`PRAGMA`.

`migrateVoiceMetadata` memeriksa kolom lewat `PRAGMA table_info` pada startup dan menambahkan enam kolom metadata (`review_status`, `unmatched`, `is_demo`, `batch_id`, `batch_summary`, `catalog`) yang belum ada, lalu membuat indeks unik batch. `migrateMenuStatus` memeriksa kolom `menu_items` lewat `PRAGMA table_info` dan menambahkan kolom `active` (`DEFAULT 1`) serta `archived_at` (`DEFAULT ''`) pada database lama tanpa mengubah data menu yang sudah ada. Kedua migrasi ini berjalan sebelum penanda `schema_ready_v1` ditulis. Data lama memperoleh default kosong/array kosong/0 (atau `active=1` untuk menu), tanpa mengubah nilai transaksi. Ringkasan mengecualikan transaksi berstatus `pending` atau `discarded`, serta transaksi demo (`is_demo=1`). Pada Hands-Free, gangguan mikrofon, kegagalan transkripsi dan klip tanpa teks yang ambigu menandai batch lokal sebagai `incomplete`. Klip dengan `ignored: true` (sapaan atau tanda musik/bising yang jelas) dilewati tanpa memicu review. Setiap transaksi hasil batch tersebut memakai `review_status=pending` dan peringatan di `unmatched` sampai diperiksa. Penanda lokal opsional ini tidak mengubah schema database atau data lama. `GET /api/v1/transactions` memakai satu batch read (`db.batch`) dan tidak menyertakan kolom `catalog` yang hanya dibutuhkan saat `PATCH`.

Profil toko memakai key localStorage `petung.store.profile.v1`, sedangkan katalog perangkat disimpan di `petung.store.catalog.v1` sebagai cache lokal yang disinkronkan dengan `menu_items` di Turso melalui `GET/PUT /api/v1/menu`; draft, snapshot, dan status dismiss overlay Tutup Hari berada di localStorage dengan key `petung.close.drafts.v1`, `petung.close.snapshots.v1`, dan `petung.close.overlay.dismissed.v1` melalui `frontend/src/lib/closing.ts`. Go tetap tidak memakai database.


## Isolasi data per toko (`tenancy_v1`)

Branch `feat/store-isolation` menambahkan kepemilikan per akun dengan `store_id`/`user_id` dari sesi server (`resolveStoreContext`), bukan input klien (`storeId` query diabaikan). Migrasi lazy `migrateTenancyV1` ([tenancy-v1.ts](frontend/src/lib/server/migrations/tenancy-v1.ts)) hanya menambah tabel/kolom/indeks; data lama tidak ditebak pemiliknya (lihat [docs/tenancy-v1.md](frontend/docs/tenancy-v1.md) untuk rollback).

- `stores`: `id` TEXT PK (`local` untuk fallback tanpa auth; `w`+15 hex untuk akun dari hash `google:<sub>`), `user_id` TEXT pemilik, `name`, `city`, `opening_time`, `closing_time`, `created_at`; unique parsial `stores_user(user_id) WHERE user_id <> ''` (satu akun satu toko; `POST /v1/stores` kedua -> 409).
- `store_profiles`: `store_id` TEXT PK, `user_id` pencatat, `value` JSON profil (sama dengan format `store_profile`), `updated_at`.
- `store_menu_items`: PK `(store_id, id)`, `user_id` pencatat, `name`, `price`, `category`, `aliases` JSON, `position`, `active`, `archived_at`; indeks `store_menu_items_store(store_id, position)`; tiap toko baru di-seed dari `SEED_MENU`.
- `transactions`: tambah kolom `store_id TEXT NOT NULL DEFAULT ''` dan `user_id TEXT NOT NULL DEFAULT ''`; indeks `transactions_store_at(store_id, at_utc)`; indeks unik batch `transactions_store_batch_id(store_id, batch_id) WHERE batch_id <> ''` (menggantikan `transactions_batch_id`). Baris lama `store_id=''`/`user_id=''` tidak terlihat akun mana pun.
- `voice_events`: tambah `store_id`/`user_id` DEFAULT ''; indeks `voice_events_store(store_id, device, seq DESC)`; `device` = SHA-256 `store_id:user_id:x-voice-key`; baris lama tidak terlihat.
- Tabel lama `menu_items`, `settings.store_profile`, `users`, `sessions` tidak diubah. Laporan angka legacy: `node --env-file=.env.local frontend/scripts/legacy-counts.mjs` (hanya angka).

## Admin internal, growth (voucher, referral, akses, support)

Kode admin di `frontend/src/app/admin/` dan `frontend/src/lib/server/admin/` memakai database customer (bukan ADMIN_DATABASE_URL) dengan tabel terpisah `admin_users`, `admin_sessions`, `accounts`, `events`, `visits`, `product_sales`, `payments`, `uptime_pings`, `feedback`, `access_log` (append-only) yang dibuat `adminDatabase()` tanpa data seed. Cookie admin `sebut_admin_session` terpisah dari `petung_session`; `/admin` dikecualikan dari redirect login Google di `proxy.ts`. Semua `/api/admin/*` dicek `requireAdminApi` (401 tanpa sesi admin; 403 analyst pada menu sensitif). Admin lokal dibuat dengan `npm run admin:create -- <username> [super_admin|analyst]` + env `ADMIN_PASSWORD`.

Migrasi aditif `growth_v1` ([growth-v1.ts](frontend/src/lib/server/migrations/growth-v1.ts)) membuat:

| Tabel | Isi dan aturan |
| --- | --- |
| `app_settings` | key-value; default `referral_reward_days='14'` (boleh 14/30). |
| `vouchers` | `code_norm` UNIQUE (disimpan di DB; default seed `SEBUT7HARI` 7 hari), `code_display`, `days` 1–365, `active`, `max_uses` NULL/≥1, `used_count`, `valid_from`, `valid_until`, `created_at/updated_at/updated_by`. |
| `voucher_redemptions` | `voucher_id`, `store_id` UNIQUE, `user_id` UNIQUE, `days`, `redeemed_at`, `grant_id`; satu akun/toko hanya sekali. |
| `voucher_attempts` | `store_id` PK, `window_start`, `count`; maks 5 percobaan/15 menit (dipersistensi, tidak ikut rollback saat redeem gagal). |
| `store_access` | `store_id` PK, `user_id`, `expires_at`, `revoked_at`, `revoke_reason`, `updated_at`. |
| `access_grants` | ledger `id`, `store_id`, `user_id`, `kind` (`voucher`,`referral_invite`,`referral_reward`,`admin_extend`), `source_id`, `days`, `starts_at`, `ends_at`, `status` (`active`/`cancelled`), `created_by`, pembatalan + alasan. Hari baru dijumlahkan ke `store_access.expires_at` berjalan. |
| `access_exempt` | `user_id` PK; diisi dari `users` yang sudah ada saat migrasi (pengguna lama tidak dikunci). |
| `referral_profiles` | `store_id` PK, `user_id` UNIQUE, `code` UNIQUE (8 karakter), `created_at`; link `/r/<code>` set cookie `sebut_ref` 30 hari. |
| `referrals` | pengajak (`referrer_store_id`/`referrer_user_id`), diajak (`referred_store_id`/`referred_user_id` UNIQUE), `code`, `status` (`pending`,`rewarded`,`cancelled`), `reward_days` snapshot, `invite_grant_id`, `reward_grant_id`, waktu + `cancel_reason`. Hadiah pengajak diberikan saat transaksi pertama toko diajak (`createTransaction`/`saveVoiceBatch`). |
| `support_tickets` | `id`, `store_id`, `user_id`, `subject`, `message`, `status` (`new`,`in_progress`,`done`), `created_at/updated_at`. |
| `support_messages` | `ticket_id`, `sender` (`user`/`admin`), `admin_id`, `body`, `created_at`. |

Env `ACCESS_ENFORCEMENT_ENABLED` default mati; bila `1/true/on/yes`, `assertVoiceAllowed` menolak endpoint pencatatan suara (transcribe POST, orders/parse, owner/batches, owner/batches/summarize, transaksi `source:"voice"`) untuk akun non-exempt tanpa akses aktif; baca data/riwayat tetap boleh. Detail: [docs/growth-admin.md](frontend/docs/growth-admin.md).

## Relasi dan perbedaan implementasi Go

Relasi `transactions.items[].menuId` ke `menu_items.id` diperiksa oleh aplikasi. Schema saat ini tidak mendefinisikan foreign key SQL. Item transaksi tersimpan di kolom JSON dan ringkasan dihitung dari transaksi saat diminta.

Service Go di `be/` hanya menyediakan transkripsi fallback (`POST /v1/transcribe`), health check, dan dokumentasi API. Go tidak lagi membuka database, membuat tabel, mengimpor JSON lama, atau menyimpan transaksi/menu. SQLite lama (`be/data/petung.db`, sebelumnya diatur melalui `DATA_DIR`) dan backup JSON tetap berada di disk, tetapi tidak dibaca atau diubah; tidak ada migrasi otomatis ke Turso. Penanda Go lama `legacy_json_v1` tidak dipakai lagi. Seluruh penyimpanan aktif ditangani Next.js melalui Turso.

Konfigurasi Go tersedia di `be/.env.example`, dengan nilai lokal di `be/.env` yang diabaikan Git. Go memakai `TEMP_DIR` untuk file audio sementara yang dihapus setelah request; `DATA_DIR` dan seluruh `LLM_*` tidak dipakai lagi. Browser mengirim audio per ucapan ke route Next.js `POST /api/v1/transcribe`. Konfigurasi server Next.js ada di `frontend/.env.example`. `TRANSCRIBE_PROVIDER` memilih `groq`, `deepgram`, `openrouter`, atau `server` (Go). Jika kosong, pilih yang pertama tersedia dari `GROQ_API_KEY`, `DEEPGRAM_API_KEY`, `TRANSCRIBE_API_KEY` (OpenRouter), lalu Go. Semua key hanya untuk server. Groq memakai `GROQ_MODEL` dan mencoba `GROQ_RETRY_MODEL` untuk hasil beraksara non-Latin kecuali `GROQ_HYBRID_RETRY=0`. Saat terjadi gangguan jaringan, respons tidak valid, HTTP 429 atau 5xx, Groq beralih ke Deepgram (`DEEPGRAM_MODEL`, `DEEPGRAM_LANGUAGE`), lalu Go. Deepgram dan OpenRouter hanya memakai Go sebagai cadangan. Cadangan yang tidak dikonfigurasi dilewati. Go memakai `TRANSCRIBE_SERVER_URL` atau URL lama `NEXT_PUBLIC_TRANSCRIBE_URL` dan dapat menjadi cadangan jika layanan utama mengalami gangguan. Go menghapus audio sementara setelah request. `CORS_ORIGIN` di Go hanya relevan untuk akses langsung dari browser.


## Penyimpanan stt-audio-dataset

Next.js mengunggah audio setelah memberi hasil STT ke browser bila pengguna login dan memilih kontribusi di perangkat (`petung.stt-audio-dataset.enabled.v1` di localStorage). Ini berlaku untuk klip yang diproses semua provider server. Arsip bersifat best effort. Riwayat teks `voice_events`, transaksi, dan schema Turso tetap sama. Go dan [installer VPS](infra/transcribe/setup-transcribe.sh) melayani transkripsi tanpa menyimpan dataset.

Cloudflare R2 menyimpan satu objek privat `stt-audio-dataset/<id>.zip` per klip. ID adalah 32 digit heksadesimal. ZIP berisi audio asli (maksimal 8 MiB) dan `metadata.json` versi 1. Metadata memuat `schemaVersion`, `id`, `provider`, `model` bila diketahui, `hypothesis` (teks perkiraan tersamarkan, maksimal 1200 karakter), `audio` (nama file di ZIP), `audioBytes`, `language` (`id`), dan `capturedAt` (ISO 8601 UTC). Upload bersyarat mempertahankan objek pertama untuk ID yang sama. Atur lifecycle R2 30 hari pada prefiks `stt-audio-dataset/`. Teks model perlu ditinjau sebelum dipakai sebagai label. Arsip VPS versi sebelumnya tidak disalin atau dihapus, dan perlu ditangani terpisah jika pernah dikumpulkan.

Next.js membaca `AUDIO_ARCHIVE_URL` dari environment server atau `frontend/.env.local`. Nilainya berisi Access Key ID, Secret Access Key, endpoint R2, dan nama bucket. Simpan sebagai secret. Transkripsi fallback tetap memakai `TRANSCRIBE_SERVER_URL` dan dapat memakai `TRANSCRIBE_SERVER_TOKEN` dari `/etc/sebut-transcribe/token.env`. Lihat [setup R2 dan VPS](infra/transcribe/README.md).
