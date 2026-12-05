# Petung AI

Pembukuan suara untuk warung makan. Demo: warung makan di Yogyakarta.

| Layar | Fungsi |
| --- | --- |
| **Kasir Suara** (`/`) | Pelanggan menyebut pesanan ("Nasi 2, rendang 1, perkedel 2, kuah gulai 1"), menu dan jumlah terpilih otomatis. Kasir tinggal cek, ubah jumlah, lalu bayar (Tunai/QRIS). `/?demo` mengisi contoh pesanan. |
| **Catat Seharian** (`/owner`, menu "Catat") | Mic menyala seharian. Kalimat yang sepenuhnya dikenali langsung dicatat dengan harga menu. Bagian yang belum dikenali masuk draft untuk dicocokkan atau dikonfirmasi sebelum disimpan. Bisa diubah/dihapus. Konsumsi karyawan dicatat sebagai biaya, tidak ditagih. |
| **Foto Struk Belanja** (`/struk`) | Alur terpisah dari kasir. Foto nota belanja, AI membaca barang dan harga, tanggalnya dapat dikoreksi, lalu disimpan sebagai belanja modal (bahan) atau operasional. |
| **Laporan** (`/dashboard`) | Pendapatan vs belanja modal vs operasional vs laba, harian dan mingguan. |

![Kasir](docs/screenshots/kasir.png)

## Menjalankan

```bash
cd frontend
npm install
cp .env.example .env.local   # konfigurasi database, LLM, dan server transkripsi
npm run dev                   # http://localhost:3000
npm run build && npm start    # build produksi (service worker aktif)
```

## API

Semua akses data lewat `src/lib/api/` (interface `PetungApi`).

- `live` (default) memakai Route Handler Next.js di `/api/v1/...`. Semua endpoint data, parse pesanan, dan foto struk berjalan dalam deployment yang sama. `NEXT_PUBLIC_API_URL=/api`.
- `mock` tersedia untuk demo dengan `NEXT_PUBLIC_API_MODE=mock`. Data demo disimpan di `localStorage`.

Server membaca konfigurasi LLM dari environment privat. Isi `LLM_URL` lengkap sampai `/chat/completions`, `LLM_MODEL`, dan `LLM_API_KEY` jika provider memerlukan autentikasi. Aktifkan `LLM_VISION=true` untuk model yang mendukung foto struk. Provider cadangan memakai prefix `LLM_FALLBACK`. Timeout per percobaan memakai `LLM_TIMEOUT_MS`, default 20000 ms. Retry default satu kali untuk HTTP 429/5xx, dengan waktu tunggu maksimal 2 detik sebelum beralih provider. Output dan harga menu divalidasi server, total dihitung ulang, dan hasil AI ditinjau sebelum disimpan.

Aplikasi memakai database remote Turso/libSQL melalui `@libsql/client` saat development dan deployment. Isi `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` di `.env.local`. URL mendukung `libsql://` atau `https://`. Kedua variabel dibaca di server. Koneksi yang berhasil membuat tabel dan indeks secara otomatis. Tabel `transactions` menyimpan item sebagai array JSON, dengan indeks waktu UTC dan tipe transaksi. Tabel `migrations` kompatibel dengan skema Go. PATCH memakai transaksi SQL, ringkasan memakai batas hari WIB, dan `staff_meal` masuk biaya operasional. Database baru dimulai dengan transaksi kosong. Menu disimpan dalam tabel `menu_items` (nama, harga rupiah, kategori, alias, dan urutan). Migrasi `menu_seed_v1` mengisi menu awal dari `src/lib/menu.ts` sekali. Perubahan dan penghapusan menu di database dipertahankan saat aplikasi mulai ulang.

`GET /api/v1/menu` dan konteks LLM memakai menu Turso yang sama. Server menyimpan cache menu selama 30 detik per instance dan menggabungkan pemuatan bersamaan menjadi satu query. Perubahan langsung di database terlihat pada parsing setelah cache diperbarui. Kasir dan Catat memuat menu saat layar dibuka untuk menghangatkan cache. Parsing memakai satu panggilan LLM pada jalur sukses, mengembalikan item dan total yang dihitung server. Saat transaksi dibuat atau item transaksi diedit, server mengambil harga terbaru dari database. Edit metadata mempertahankan item dan harga historis. UI langsung menampilkan transkrip dan status pemrosesan sambil menunggu hasil LLM.

Migrasi `transaction_created_at_v1` menambahkan waktu penyimpanan `created_at` (API `createdAt`). Nilai transaksi lama diisi dari `at` sebagai fallback karena waktu penyimpanan aslinya tidak tersedia. Tanggal pilihan pada struk disimpan sebagai `at` pukul 00.00 WIB dan menentukan periode laporan. Waktu penyimpanan baru dibuat server dan dipertahankan ketika transaksi diedit.

Catat Seharian menahan hasil dengan `unmatched` sebagai draft review di layar. Pengguna bisa mencocokkan bagian ucapan ke menu, mengubah jumlah, menyimpan item yang dikenali secara eksplisit, atau membuang draft. Beberapa draft dapat menunggu sementara mic tetap berjalan. Draft review tersimpan dalam state layar selama halaman terbuka.

Riwayat struk memanggil `GET /api/v1/transactions?types=belanja_modal,operasional&limit=6`. Filter dan pembatasan dijalankan di SQL sebelum pemeriksaan ukuran respons, sehingga riwayat tetap dapat dimuat saat total data melebihi 5000 transaksi.

Untuk membawa database Go yang sudah berisi transaksi ke Turso, hentikan proses Go, buat backup SQLite, lalu impor backup itu melalui tooling Turso. Data mock di browser tetap terpisah dari database server.

Kontrak endpoint dan JSON: [docs/API.md](../docs/API.md).

Suara memakai Web Speech API browser (`id-ID`) bila tersedia. Browser yang tidak mendukung API itu, atau gagal memulai pengenalan suara, memakai `MediaRecorder`. Rekaman dikirim langsung dari browser ke URL lengkap dalam `NEXT_PUBLIC_TRANSCRIBE_URL`, misalnya `https://stt.example.com/v1/transcribe`. Server transkripsi menerima `POST multipart/form-data`, field `audio`, dan mengembalikan `{"text":"nasi dua","language":"id-ID"}`. Bahasa boleh dihilangkan dan akan memakai default `id-ID`. Batas client 8 MiB dan timeout 120 detik. File dikirim memakai nama `audio.webm`; server perlu mendekode berdasarkan isi file karena MIME bergantung browser.

Pada layar Catat, pengenalan suara berjalan mandiri dari request ringkasan LLM. Saat batch sebelumnya menunggu respons, ucapan berikutnya tetap masuk ke transkrip. Engine memulihkan error sementara tanpa menunggu `onend`. Sesi diberi waktu sampai 30 detik untuk hasil teks pertama. Setelah ada hasil, watchdog mengganti sesi tanpa kemajuan teks selama 8 detik, termasuk bila event suara atau hasil lama terus berulang. Pada iOS, engine memakai sesi per ucapan (`continuous=false`) sambil aplikasi tetap menyambung sesi otomatis, jeda restart 500 ms, dan watchdog 30 detik untuk mengurangi pemutusan paksa sesi Safari. Status layar membedakan persiapan mic, mic aktif yang menunggu hasil pertama, penerimaan transkrip, dan penyambungan ulang. Error jaringan dan kegagalan capture audio ditampilkan saat recovery. Penolakan izin langsung menghentikan sesi dan menampilkan pesan. Diagnosis perangkat dapat dibuka lewat tombol Diagnostik suara di Catat atau `/owner?debug=1`, dengan tombol Salin log dan teks yang dapat disalin manual pada iPhone. Log memuat browser, konteks HTTPS, status koneksi, event, restart, error, dan watchdog.

Server transkripsi harus mengizinkan origin PWA melalui CORS dan menggunakan HTTPS saat PWA diakses melalui HTTPS. Variabel `NEXT_PUBLIC_TRANSCRIBE_URL` terlihat di browser dan disertakan saat build. Jika belum diisi, transkripsi browser dan input teks tetap dapat digunakan, sedangkan fallback rekaman menampilkan pesan konfigurasi. Error Web Speech API setelah pengenalan sudah berjalan ditampilkan ke pengguna.

## Deployment Vercel

Set Root Directory proyek Vercel ke `frontend`. Gunakan `TURSO_DATABASE_URL` remote libSQL dan `TURSO_AUTH_TOKEN`, konfigurasi provider LLM, serta `NEXT_PUBLIC_TRANSCRIBE_URL` ketika server transkripsi tersedia. Konfigurasi Turso wajib tersedia saat aplikasi mengakses data. Tes otomatis memakai SQLite sementara dengan `NODE_ENV=test`. Route Handler memakai runtime Node.js dengan anggaran maksimal 300 detik, mengikuti batas paket deployment. Maksimal 12 request aktif dan default 4 pekerjaan LLM aktif berlaku per instance.

Folder `be` dapat dijalankan terpisah untuk server transkripsi. Aplikasi Next.js memakai URL transkripsi publik yang dikonfigurasi.

## Verifikasi

```bash
npm test
npm run lint
npm run build
```

Tes menjalankan Route Handler dengan SQLite sementara dan provider HTTP lokal untuk memeriksa CRUD, rollback PATCH, pembaruan bersamaan, filter waktu, laporan WIB, retry/fallback LLM, vision, dan upload langsung ke server transkripsi.

## Ringan

- Tanpa library UI/grafik: CSS sendiri, grafik batang SVG buatan sendiri.
- `next/font` dengan subset latin, 2 ketebalan.
- Layar suara, kamera, dan laporan di-`dynamic import` per rute.
- Foto struk diperkecil di browser (maks 1600 px, WebP) sebelum dikirim.
- PWA: manifest + service worker kecil (cache app shell dan aset statis saja).

## Catat Seharian (voice)

Speech is captured continuously with Web Speech. The live text grows across
browser restarts. A batch is sent for AI summary after `QUIET_MS` (4 s default,
adaptive 2.5 s on closing cues / 6.5 s on hanging connectors,
`src/lib/transcript-batcher.ts`) with no speech results. Interim and final
results restart that timer. Session restarts, including the platform-specific watchdog, do
not. Open `/owner?debug=1` for a recognition and batch trace overlay.
