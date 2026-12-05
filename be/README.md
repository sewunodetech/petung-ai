# Petung AI — backend Go

Backend Go dengan SQLite melalui driver pure Go `modernc.org/sqlite`. Mengikuti [kontrak frontend](../docs/API.md).

Alur suara: audio → antrean tunggal (ffmpeg → whisper.cpp) → lepas slot STT dan hapus audio → cloud LLM lewat REST → validasi JSON dan harga menu. Cloud LLM maksimal 4 request bersamaan secara default; tidak menahan slot Whisper.

## Mulai

Prasyarat: Go 1.23+, Make, `ffmpeg`, binary `whisper-cli`, dan model multilingual Whisper (`.bin`, bukan model teks `.gguf`). Go hanya diperlukan saat build. Binary API bisa dijalankan tanpa Go/Node/Python.

```bash
cd be
cp .env.example .env
# Edit .env: WHISPER_BIN, WHISPER_MODEL, LLM_URL, LLM_API_KEY, LLM_MODEL.
make run
```

`make run` build binary statis ke `bin/petung-api`, membaca `.env`, lalu menjalankannya di `127.0.0.1:8000`. `.env` adalah file shell; kutip nilai yang mengandung spasi/karakter khusus. Jika menjalankan binary langsung, ekspor env sendiri:

```bash
set -a
. ./.env
set +a
./bin/petung-api
```

Server tetap dapat menjalankan menu/transaksi/ringkasan tanpa Whisper atau key LLM. AI yang belum dikonfigurasi mengembalikan error, bukan hasil mock. `/healthz` hanya liveness dan status konfigurasi; bukan bukti model/provider siap.

## Swagger: lihat dan coba API

Buka **[http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)** setelah `make run`. Alamat root `/` juga mengarahkan ke `/docs`.

Pilih endpoint → **Try it out** → isi JSON atau pilih file audio/gambar → **Execute**. Status HTTP, response body, dan contoh curl akan tampil di halaman. Mulai dari `GET /healthz` dan `GET /v1/menu`; untuk Whisper tanpa LLM, coba `POST /v1/transcribe`. Parse pesanan/struk membutuhkan provider LLM yang sudah dikonfigurasi. POST/PATCH/DELETE transaksi mengubah data nyata, bukan sandbox.

Spesifikasi **[http://127.0.0.1:8000/openapi.json](http://127.0.0.1:8000/openapi.json)** dapat diimpor ke Postman atau alat OpenAPI lain. Semua request Swagger memakai origin backend yang sedang dibuka, jadi tidak perlu mengganti URL jika port berubah. Origin frontend di `CORS_ORIGIN` tetap didukung.

UI dan spesifikasi disertakan dalam binary melalui `go:embed`. Swagger UI **5.36.0** (Apache-2.0, lihat [LICENSE](internal/app/apidocs/LICENSE) dan [NOTICE](internal/app/apidocs/NOTICE)) disimpan sebagai file statis lokal; tidak membutuhkan CDN, Node, framework Go, atau proses server tambahan. JavaScript berjalan di browser. Validator online dinonaktifkan; spec tidak dikirim ke layanan validasi eksternal. Sumber aset: [swagger-ui-dist](https://www.npmjs.com/package/swagger-ui-dist/v/5.36.0), mengikuti [instalasi statis Swagger UI](https://swagger.io/docs/open-source-tools/swagger-ui/usage/installation/).

### Format audio dari UI web

Disarankan **WebM dengan codec Opus**, mono, bitrate awal **24–32 kbps**. Gunakan `MediaRecorder.isTypeSupported('audio/webm;codecs=opus')` sebelum memilih MIME; jika tidak didukung, gunakan format rekaman yang tersedia pada browser. Backend menerima format yang bisa dibaca ffmpeg dan tidak bergantung pada ekstensi filename untuk decoding. WAV 16 kHz mono PCM tetap diterima, tetapi upload biasanya lebih besar daripada Opus. Browser tidak perlu menjamin sample rate 16 kHz karena backend melakukan resampling sebelum Whisper.

Referensi browser: [pemeriksaan MIME MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static) dan [opsi MIME/bitrate MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/MediaRecorder). Ini panduan format; pemilihan MIME dan bitrate di frontend belum diubah oleh penambahan Swagger.

## Konfigurasi `.env`

File konfigurasi aktif adalah `be/.env` (tersembunyi dari `ls` biasa; lihat dengan `ls -a be`). Referensinya [`.env.example`](.env.example). Nilai relatif dihitung dari direktori kerja proses; jalankan `make run` dari folder `be`. Setelah mengubah `.env`, hentikan dan jalankan kembali backend. Jangan menimpa `.env` yang sudah diisi dengan menyalin contoh ulang.

Yang perlu disesuaikan untuk pipeline lengkap: `WHISPER_BIN`, `WHISPER_MODEL`, `LLM_URL`, `LLM_MODEL`, dan key provider `LLM_API_KEY`. Fallback opsional. Jika fitur foto struk dipakai, pilih model yang mendukung gambar dan set `LLM_VISION=true`.

### Server dan resource

Nilai berikut adalah nilai awal dari `.env.example`; variabel `GOMEMLIMIT`, `GOGC`, dan `GOMAXPROCS` dibaca langsung oleh runtime Go setelah diekspor.

| Variabel | Nilai awal | Kegunaan |
| --- | --- | --- |
| `ADDR` | `127.0.0.1:8000` | Alamat dan port API. |
| `CORS_ORIGIN` | `http://localhost:3000` | Satu origin frontend yang diizinkan; wildcard `*` ditolak. |
| `DATA_DIR` | `./data` | Direktori database SQLite `petung.db`. |
| `TEMP_DIR` | `./tmp` | Direktori disk untuk upload dan WAV sementara. |
| `MAX_REQUESTS` | `12` | Maksimal request aktif, termasuk yang menunggu STT/LLM. Rentang 1–64. |
| `GOMEMLIMIT` | `64MiB` | Soft limit memori runtime Go; tidak membatasi proses Whisper/ffmpeg. |
| `GOGC` | `50` | Target pertumbuhan heap sebelum garbage collection. |
| `GOMAXPROCS` | `2` | Maksimal thread yang mengeksekusi kode Go secara bersamaan; terpisah dari thread Whisper. |

### STT / Whisper

| Variabel | Nilai awal di contoh | Kegunaan |
| --- | --- | --- |
| `STT_MODE` | `cli` | `cli`: jalankan binary per transkripsi; `sidecar`: kirim HTTP ke server Whisper yang sudah berjalan. |
| `WHISPER_BIN` | `whisper-cli` | Path executable engine inferensi. Nama tanpa path dicari melalui `PATH`. Dipakai dalam mode CLI. |
| `WHISPER_MODEL` | `./models/ggml-large-v3-turbo-q5_0.bin` | Path file bobot model yang dibaca CLI. |
| `WHISPER_LANGUAGE` | `id` | Bahasa transkripsi; `auto` untuk deteksi otomatis. |
| `WHISPER_THREADS` | `2` | Thread inferensi CLI. Rentang 1–16; thread sidecar diatur saat menjalankan `whisper-server`. |
| `FFMPEG_BIN` | `ffmpeg` | Path executable konversi audio; dipakai dalam kedua mode STT. |
| `WHISPER_URL` | `http://127.0.0.1:8081/inference` | Endpoint inferensi HTTP, hanya dipakai dalam mode sidecar. |
| `STT_TIMEOUT` | `120s` | Deadline STT termasuk upload, antrean, konversi, dan inferensi. |
| `MAX_AUDIO_SECONDS` | `60` | Durasi maksimal rekaman; audio lebih panjang ditolak. Rentang 1–300 detik. |
| `STT_QUEUE` | `2` | Maksimal penunggu selain satu STT aktif. Rentang 0–16. |

**`WHISPER_BIN` adalah program yang menjalankan inferensi, sedangkan `WHISPER_MODEL` adalah file bobot model yang digunakan program tersebut.** Ekstensi `.bin` pada nama model berarti file data biner, bukan executable `whisper-cli`.

Konfigurasi lokal yang sudah disiapkan pada mesin ini:

```dotenv
STT_MODE=cli
WHISPER_BIN=./vendor/whisper-build/bin/whisper-cli
WHISPER_MODEL=/home/anton/Koding/ai/stt-cool/models/ggml-large-v3-turbo-q5_0.bin
WHISPER_LANGUAGE=id
WHISPER_THREADS=2
```

Secara konsep, backend memanggil `whisper-cli -m /path/model.bin -f /path/audio.wav`: executable berasal dari `WHISPER_BIN`, argumen `-m` berasal dari `WHISPER_MODEL`. Model dipakai bersama kode inferensi dalam executable untuk menghasilkan teks.

Dalam mode sidecar, backend tidak menjalankan `WHISPER_BIN` atau memuat `WHISPER_MODEL` sendiri. Jalankan `whisper-server` secara terpisah dengan argumen model `-m`, kemudian arahkan backend melalui `WHISPER_URL`.

### LLM utama dan fallback

| Variabel | Nilai awal | Kegunaan |
| --- | --- | --- |
| `LLM_URL` | Kosong | URL lengkap provider utama sampai `/chat/completions`. |
| `LLM_API_KEY` | Kosong | API key provider utama; opsional untuk endpoint lokal tanpa autentikasi. |
| `LLM_MODEL` | Kosong | Nama model yang tersedia di provider utama. Wajib diisi bersama URL. |
| `LLM_VISION` | `false` | Izinkan pengiriman foto struk ke provider utama; model harus mendukung gambar. |
| `LLM_FALLBACK_URL` | Kosong | URL lengkap provider cadangan. |
| `LLM_FALLBACK_API_KEY` | Kosong | API key provider cadangan. |
| `LLM_FALLBACK_MODEL` | Kosong | Model cadangan; wajib diisi bersama URL fallback. |
| `LLM_FALLBACK_VISION` | `false` | Izinkan foto struk ke model cadangan yang mendukung gambar. |
| `LLM_TIMEOUT` | `20s` | Timeout setiap percobaan HTTP ke provider. |
| `LLM_RETRIES` | `1` | Retry tambahan per provider untuk `429/5xx`. Rentang 0–2. |
| `LLM_CONCURRENCY` | `4` | Maksimal pekerjaan LLM aktif bersamaan. Rentang 1–16. |

Jika URL, model, dan key suatu provider semuanya kosong, provider tersebut dinonaktifkan. Endpoint AI yang membutuhkan LLM mengembalikan `503` jika tidak ada provider yang sesuai. Contoh endpoint dan pola fallback dijelaskan di bagian [LLM utama + fallback](#llm-utama--fallback).

## whisper.cpp dan anggaran RAM

Default menggunakan `STT_MODE=cli`: model dimuat saat ada audio lalu proses berakhir. ffmpeg juga berada di dalam slot STT, maksimal satu proses konversi/inferensi aktif per backend. Mode sidecar memakai model yang terus tinggal di RAM.

Model default adalah **`ggml-large-v3-turbo-q5_0.bin`**, sesuai model pilihan proyek. Gunakan file lokal yang sudah ada dengan mengatur path absolut `WHISPER_MODEL`; tidak perlu menyalin atau mengunduh ulang. Sisa RAM 600 MB tetap perlu dibandingkan dengan peak RSS inferensi: ukuran file model berbeda dari total memori saat berjalan. Antrean satu-satu mencegah model ganda, tetapi bukan hard cap RAM.

Pada mesin development saat ini, model ditemukan di `/home/anton/Koding/ai/stt-cool/models/ggml-large-v3-turbo-q5_0.bin` (574.041.195 bytes). `be/.env` menunjuk file ini, dan CLI CPU dibangun di `be/vendor/whisper-build/bin/whisper-cli` dari source whisper.cpp lokal. Kedua path ini khusus mesin development; atur kembali jika pindah host.

Smoke test nyata melalui `POST /v1/transcribe` berhasil HTTP 200: potongan 3 detik dari sampel publik JFK upstream, CPU 2 thread, bahasa konfigurasi `id`, whisper.cpp 1.9.6-dev. Peak RSS proses Whisper terukur **820.616 KiB (sekitar 801 MiB)** dan waktu proses **36,77 detik**. Ini pengukuran satu sampel pada host development, bukan batas maksimum atau uji akurasi Bahasa Indonesia. Jika anggaran total yang tersedia hanya 600 MB, hasil ini melampauinya; mode on-demand membebaskan RAM setelah proses selesai, bukan menurunkan peak saat inferensi.

Jika binary Whisper belum ada, build upstream di mesin development, lalu salin binary beserta library runtime yang diperlukan dan model ke server. Contoh build CPU tanpa Python:

```bash
git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git vendor/whisper.cpp
cmake -S vendor/whisper.cpp -B vendor/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=OFF
cmake --build vendor/whisper.cpp/build --config Release -j 1
```

Set `.env` setelah build:

```bash
WHISPER_BIN=./vendor/whisper.cpp/build/bin/whisper-cli
WHISPER_MODEL=/path/lokal/ggml-large-v3-turbo-q5_0.bin
```

Jika file belum tersedia pada host lain, unduh dari [URL model yang digunakan proyek](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin) ke `be/models/ggml-large-v3-turbo-q5_0.bin`. Backend menggunakan flag `-l id -t 2 -nt -np`; audio dikonversi ke WAV 16 kHz mono PCM 16-bit. [Referensi CLI upstream](https://github.com/ggml-org/whisper.cpp/tree/master/examples/cli).

Ukur pada host target dengan rekaman representatif, termasuk rekaman maksimal 60 detik:

```bash
/usr/bin/time -v /path/whisper-cli -m /path/model.bin -l id -t 2 -nt -np -f /path/audio-16k-mono.wav
```

Profil awal `.env.example`: `GOMEMLIMIT=64MiB`, `GOGC=50`, `GOMAXPROCS=2`. **GOMEMLIMIT adalah soft limit runtime Go, bukan hard cap RSS dan tidak membatasi ffmpeg/Whisper/sidecar.** Gunakan direktori disk sungguhan untuk `TEMP_DIR`; `/tmp` atau folder repo pun bisa berada di tmpfs tergantung host. Upload audio maksimal 8 MiB, gambar 2 MiB, durasi audio 60 detik. Audio terlalu panjang ditolak. Maksimal 12 request aktif, 1 STT aktif + 2 menunggu; sisanya mendapat `503` dengan `Retry-After`. Deadline STT mencakup antrean.

File upload dibersihkan pada sukses, error, atau pembatalan request. SIGTERM membatalkan antrean/proses CLI. Setelah SIGKILL/crash, folder `tmp/upload-*` mungkin tertinggal; bersihkan saat server sudah berhenti.

### Mode sidecar opsional

```bash
./vendor/whisper.cpp/build/bin/whisper-server \
  --host 127.0.0.1 --port 8081 \
  -m /path/model.bin -l id -t 2
```

Set `STT_MODE=sidecar`, `WHISPER_URL=http://127.0.0.1:8081/inference`. Backend mengirim multipart field `file` dengan `response_format=json`; konversi tetap dilakukan backend. [Referensi whisper-server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server). Gunakan satu backend untuk satu sidecar; semaphore tidak lintas proses. Pembatalan HTTP tidak menjamin inferensi di sidecar ikut berhenti; mode CLI memberikan kontrol lifecycle proses yang lebih langsung.

## LLM utama + fallback

Isi URL **lengkap sampai `/chat/completions`**, model yang tersedia di akunmu, dan key. Contoh endpoint:

| Provider | `LLM_URL` |
| --- | --- |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` |
| Groq | `https://api.groq.com/openai/v1/chat/completions` |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` |
| OpenAI | `https://api.openai.com/v1/chat/completions` |

Contoh konfigurasi (ganti model sesuai akun, jangan gunakan placeholder secara literal):

```bash
LLM_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
LLM_API_KEY='key-gemini-milikmu'
LLM_MODEL='model-gemini-milikmu'
LLM_VISION=true
LLM_FALLBACK_URL=https://api.groq.com/openai/v1/chat/completions
LLM_FALLBACK_API_KEY='key-groq-milikmu'
LLM_FALLBACK_MODEL='model-groq-milikmu'
LLM_FALLBACK_VISION=false
```

Satu HTTP client dipakai ulang. Timeout per attempt 20 detik, retry default 1 hanya untuk `429/5xx`, backoff singkat dan menghormati `Retry-After` hingga 2 detik. Waktu tunggu lebih panjang, error koneksi/timeout, error HTTP lain, JSON/schema rusak, atau completion terpotong langsung beralih ke fallback. Batas total mencakup antrean LLM, seluruh provider, dan retry. Key dan body respons provider tidak ditulis ke log/error klien.

Request memakai `response_format: {"type":"json_object"}` dan `max_tokens:2048`. **Dukungan JSON mode/vision bergantung model/provider**; JSON mode sendiri tidak menjamin schema atau fakta benar. Backend memvalidasi output, mengambil nama/harga pesanan dari [menu.json](internal/app/menu.json), dan menghitung ulang total transaksi. Item tidak dikenal masuk `unmatched`. Menu seed sama dengan frontend.

Foto struk hanya dikirim ke provider dengan `LLM_VISION=true`; provider teks dilewati. Transkrip dikirim ke cloud untuk parse order; gambar struk dikirim ke cloud untuk ekstraksi. Model tidak mencatat transaksi otomatis: pengguna meninjau lalu menyimpan melalui API transaksi.

Endpoint yang sama juga bisa menunjuk server LLM lokal OpenAI-compatible (key opsional). Pada mesin 600 MB tersisa, jangan menganggap dua model lokal akan muat bersamaan. [Dokumentasi kompatibilitas Gemini](https://ai.google.dev/gemini-api/docs/openai).

## Tes manual

```bash
curl http://127.0.0.1:8000/healthz
curl http://127.0.0.1:8000/v1/menu

curl http://127.0.0.1:8000/v1/orders/parse \
  -H 'Content-Type: application/json' \
  -d '{"text":"nasi dua rendang satu","context":"kasir"}'

curl http://127.0.0.1:8000/v1/transcribe -F audio=@/path/rekaman.webm

# Pipeline penuh; context query kasir (default) atau owner
curl 'http://127.0.0.1:8000/v1/voice/parse?context=kasir' \
  -F audio=@/path/rekaman.webm
```

Endpoint tambahan `POST /v1/voice/parse` mengembalikan `{"text":"...","order":{"kind":"sale","items":[],"unmatched":[]}}`. Frontend saat ini memanggil `/transcribe` lalu `/orders/parse` terpisah, yang juga didukung.

Untuk frontend, isi `frontend/.env.local` dan restart Next.js:

```dotenv
NEXT_PUBLIC_API_MODE=live
NEXT_PUBLIC_API_URL=http://localhost:8000
```

Frontend saat ini mendahulukan Web Speech API jika browser mendukungnya; pada browser itu tombol mic tidak memanggil Whisper. Untuk menguji Whisper gunakan curl di atas, atau browser tanpa Web Speech API. Backend tidak mengubah pilihan engine frontend.

## Penyimpanan dan batas operasional

Semua endpoint [kontrak API](../docs/API.md) diimplementasikan: menu, transkripsi, parse pesanan/struk, CRUD transaksi, dan ringkasan harian/mingguan (WIB). Data baru kosong, tanpa seed transaksi palsu. Total uang integer rupiah, qty dapat pecahan. Total selalu dihitung dari item, nilai `total` kiriman klien diabaikan. `staff_meal` masuk biaya operasional.

Transaksi disimpan di SQLite `DATA_DIR/petung.db`. Tabel `transactions` menyimpan kolom transaksi dan array `items` sebagai JSON. Tabel `migrations` mencatat migrasi yang sudah selesai. Indeks waktu UTC dan tipe transaksi dipakai untuk filter. Ringkasan membaca record bertahap dalam rentang waktu laporan. Penulisan memakai transaksi SQL, WAL, `synchronous=FULL`, dan busy timeout 5 detik. PATCH memakai transaksi immediate untuk menjaga pembaruan bersamaan tetap konsisten. List diurutkan terbaru dan dibatasi 5.000 record atau estimasi 2 MiB data; jika melewati batas gunakan filter `from`/`to` yang lebih sempit (HTTP 400). Batas `from` inklusif dan `to` eksklusif.

Saat startup pertama, file transaksi `<id>.json` di `DATA_DIR` diimpor otomatis dalam satu transaksi SQL. ID, harga historis, dan total dipertahankan. File JSON tetap tersedia sebagai backup. Penanda migrasi mencegah impor ulang setelah transaksi diedit atau dihapus. File rusak menggagalkan startup dan membatalkan seluruh impor sehingga dapat diperbaiki lalu dicoba kembali.

Menu tetap berasal dari `menu.json` yang ditanam dalam binary. Driver SQLite mendukung build `CGO_ENABLED=0`. Makefile memakai `-mod=readonly` karena folder `vendor/` lokal digunakan untuk Whisper. Backup direktori `data/` ketika seluruh proses backend sudah berhenti, termasuk file WAL jika masih ada. API belum mempunyai autentikasi dan default hanya bind loopback; deployment publik memerlukan proteksi akses di depan API. CORS bukan autentikasi.

## Validasi

```bash
make test
make check  # go vet + race detector (memerlukan CGO/toolchain C saat tes)
make build  # binary produksi CGO_ENABLED=0
```

Tes menggunakan HTTP provider/sidecar dan binary STT pengganti: retry/fallback, JSON/schema invalid, harga menu canonical, pembatalan antrean, pemisahan STT/LLM, cleanup file, persistence, CRUD, biaya karyawan, dan CORS. Inferensi model asli dan panggilan cloud berbayar memerlukan model/key sendiri.

Tes dokumentasi memeriksa route Swagger, redirect root, referensi schema OpenAPI, field upload, dan POST same-origin tanpa membuka origin asing. Smoke test Chromium headless juga memverifikasi 11 operasi tampil, Execute GET menu (200), Execute POST transaksi (201) dengan direktori data sementara, serta file picker audio; tanpa error JavaScript atau request halaman ke layanan eksternal.
