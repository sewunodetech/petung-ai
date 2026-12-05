# Petung AI — service transkripsi Go

Service ini hanya menangani fallback transkripsi audio ketika Web Speech API/transkripsi bawaan perangkat tidak tersedia. Alur: browser merekam audio → `POST /v1/transcribe` → ffmpeg → whisper.cpp → teks. Parsing pesanan/struk, menu, transaksi, dan laporan ditangani Next.js.

Tidak ada database, seed menu, atau provider LLM di Go. File SQLite lama di `be/data/` dan backup JSON dibiarkan di disk tanpa dibaca/diubah. Tidak ada migrasi otomatis ke Turso. `DATA_DIR` dan semua konfigurasi `LLM_*` lama tidak dipakai lagi.

## Struktur kode

Kode Go berada langsung di `be/`, tanpa folder `cmd` atau `internal`. Empat file utama:

- `main.go`: menjalankan server dan menangani shutdown.
- `config.go`: konfigurasi environment dan default.
- `server.go`: endpoint transkripsi, upload, CORS, error, dan dokumentasi API.
- `stt.go`: antrean, konversi ffmpeg, inferensi CLI/sidecar, dan helper HTTP sidecar.

Tes berada di `app_test.go`. Folder `apidocs/` berisi aset Swagger lokal dan spesifikasi, bukan service tambahan.

## Menjalankan

Prasyarat: Go 1.23+ dan Make untuk build; `ffmpeg`, binary `whisper-cli`, serta model multilingual Whisper `.bin` untuk mode CLI. Binary Go tidak membutuhkan Node/Python.

```bash
cd be
cp .env.example .env # hanya saat pertama kali; pertahankan konfigurasi lokal yang sudah ada
# Atur WHISPER_BIN, WHISPER_MODEL, dan CORS_ORIGIN di .env.
make run
```

`make run` membangun `bin/petung-api`, mengekspor `be/.env`, lalu menjalankan server pada `127.0.0.1:8000`. `.env` adalah file shell; kutip nilai yang mengandung spasi atau karakter khusus. Path relatif dihitung dari direktori kerja proses. Saat menjalankan binary langsung, ekspor environment sendiri. Restart server setelah mengubah konfigurasi.

Di `frontend/.env.local` (atau environment deployment):

```dotenv
NEXT_PUBLIC_TRANSCRIBE_URL=http://localhost:8000/v1/transcribe
```

URL dipanggil langsung oleh browser, jadi gunakan URL HTTPS yang dapat dijangkau perangkat untuk deployment HTTPS. Atur `CORS_ORIGIN` di Go sesuai origin frontend. Frontend sudah memakai pengenalan suara browser bila tersedia, lalu merekam audio sebagai fallback ketika API tersebut tidak tersedia atau gagal dimulai. Error saat pengenalan berlangsung ditampilkan kepada pengguna. Setelah teks diterima, frontend memakai API Next.js untuk parsing dan penyimpanan.

## API

- `POST /v1/transcribe`: multipart/form-data dengan field `audio`, maksimal 8 MiB dan 60 detik secara default. Respons `{ "text": "nasi dua", "language": "id-ID" }`.
- `GET /healthz`: `{ "status": "ok", "sttMode": "cli" }`, hanya liveness; tidak memeriksa kesiapan model/binary.
- `GET /docs`, `GET /openapi.json`: Swagger UI lokal dan spesifikasi transkripsi/health. `/` mengarahkan ke `/docs`.

Endpoint Go lama untuk menu, parsing, transaksi, dan ringkasan mengembalikan 404. CORS mendukung GET, POST, dan OPTIONS untuk origin frontend yang dikonfigurasi serta origin Swagger sendiri.

```bash
curl -F 'audio=@rekaman.webm' http://localhost:8000/v1/transcribe
```

Gunakan WebM/Opus mono sekitar 24–32 kbps jika browser mendukungnya; periksa `MediaRecorder.isTypeSupported()`, lalu gunakan format browser yang tersedia. Backend menerima format yang bisa dibaca ffmpeg dan mengonversi menjadi WAV mono PCM 16-bit 16 kHz.

Upload dialirkan ke direktori privat di disk dan dihapus setelah request, termasuk saat gagal. Konversi dan inferensi berbagi satu slot, dengan antrean terbatas. Error berbentuk `{ "error": "pesan" }`: 400 untuk upload tidak valid, rekaman kosong, atau kerusakan/format audio yang dikenali decoder; 403 untuk origin ditolak; 503 dengan `Retry-After: 2` saat antrean penuh; 504 untuk timeout; dan 502 untuk kegagalan infrastruktur ffmpeg/Whisper/sidecar. Tidak ada transkrip mock.

Konversi WAV memakai `-bitexact` agar header tanpa metadata berukuran 44 byte dan rekaman tanpa sampel dapat ditolak sebelum inferensi. Jika ffmpeg gagal, diagnostik stderr dibatasi 4096 byte dan dicatat hanya di log server, bukan respons HTTP. Log ini dapat memuat path dan metadata rekaman; kelola sebagai log privat. File audio tetap dihapus setelah request.

Swagger UI 5.36.0 disertakan dalam binary melalui `go:embed`, tanpa CDN atau proses tambahan. Lisensi Apache-2.0: [LICENSE](apidocs/LICENSE) dan [NOTICE](apidocs/NOTICE). Validator online dinonaktifkan.

## Konfigurasi

Referensi: [`.env.example`](.env.example). Simpan nilai lokal di `be/.env` yang diabaikan Git. Contoh env hanya memuat `ADDR`, `CORS_ORIGIN`, `WHISPER_BIN`, dan `WHISPER_MODEL`. Pengaturan lanjutan di bawah bersifat opsional dan memakai default di kode bila tidak diisi.

| Variabel | Default | Kegunaan |
| --- | --- | --- |
| `ADDR` | `127.0.0.1:8000` | Alamat listener. |
| `CORS_ORIGIN` | `http://localhost:3000` | Daftar origin frontend dipisahkan koma; wildcard `*` ditolak. Nilai satu origin tetap kompatibel. |
| `TEMP_DIR` | `./tmp` | Upload/WAV sementara; gunakan disk, bukan tmpfs untuk host RAM kecil. |
| `MAX_REQUESTS` | `12` | Batas request aktif termasuk antrean, rentang 1–64. |
| `GOMEMLIMIT` | Default runtime Go | Soft limit runtime Go; tidak membatasi Whisper/ffmpeg. |
| `GOGC` | Default runtime Go | Target GC runtime Go. |
| `GOMAXPROCS` | Default runtime Go | Paralelisme runtime Go; terpisah dari thread Whisper. |

### STT / Whisper

| Variabel | Nilai awal di contoh | Kegunaan |
| --- | --- | --- |
| `STT_MODE` | `cli` | `cli`: jalankan binary per transkripsi; `sidecar`: kirim HTTP ke server Whisper yang sudah berjalan. |
| `WHISPER_BIN` | `whisper-cli` | Path executable engine inferensi. Nama tanpa path dicari melalui `PATH`. Dipakai dalam mode CLI. |
| `WHISPER_MODEL` | `./models/ggml-large-v3-turbo-q5_0.bin` | Path file bobot model yang dibaca CLI. |
| `WHISPER_LANGUAGE` | `id` | Bahasa transkripsi; `auto` untuk deteksi otomatis. |
| `WHISPER_THREADS` | `2` | Thread inferensi CLI. Rentang 1–16; thread sidecar diatur saat menjalankan `whisper-server`. |
| `WHISPER_ADAPTIVE_CONTEXT` | `false` | Opt-in konteks audio mengikuti durasi WAV; berlaku untuk CLI (`-ac`) dan sidecar (`audio_ctx`). Mengurangi kerja encoder untuk rekaman pendek; dapat mengubah hasil transkripsi. |
| `FFMPEG_BIN` | `ffmpeg` | Path executable konversi audio; dipakai dalam kedua mode STT. |
| `WHISPER_URL` | `http://127.0.0.1:8081/inference` | Endpoint inferensi HTTP, hanya dipakai dalam mode sidecar. |
| `STT_TIMEOUT` | `120s` | Deadline STT termasuk upload, antrean, konversi, dan inferensi. |
| `MAX_AUDIO_SECONDS` | `60` | Durasi maksimal rekaman; audio lebih panjang ditolak. Rentang 1–300 detik. |
| `STT_QUEUE` | `2` | Maksimal penunggu selain satu STT aktif. Rentang 0–16. |

**`WHISPER_BIN` adalah program yang menjalankan inferensi, sedangkan `WHISPER_MODEL` adalah file bobot model yang digunakan program tersebut.** Ekstensi `.bin` pada nama model berarti file data biner, bukan executable `whisper-cli`.

Konfigurasi lokal yang sudah disiapkan pada mesin ini (Intel iGPU melalui Vulkan):

```dotenv
STT_MODE=sidecar
WHISPER_URL=http://127.0.0.1:18081/inference
WHISPER_ADAPTIVE_CONTEXT=true
WHISPER_BIN=./vendor/whisper-vulkan/bin/whisper-cli
WHISPER_MODEL=/home/anton/Koding/ai/stt-cool/models/ggml-large-v3-turbo-q5_0.bin
LD_LIBRARY_PATH=/home/anton/Koding/hackaton/petung-ai/be/vendor/whisper-vulkan/bin
FFMPEG_BIN=/home/anton/.local/bin/ffmpeg
WHISPER_LANGUAGE=id
WHISPER_THREADS=2
```

`LD_LIBRARY_PATH` memastikan executable memakai library Vulkan yang disalin bersama binary, bukan library dari direktori build lain. Nilai lokal berada di `be/.env` dan dimuat oleh unit systemd user `~/.config/systemd/user/petung-transcribe.service`. Unit memakai working directory `be/`, `Restart=on-failure`, dan aktif saat boot melalui `default.target` dengan lingering user aktif. Setelah mengganti `.env` atau membangun ulang backend, jalankan `systemctl --user restart petung-transcribe`; log tersedia lewat `journalctl --user -u petung-transcribe -f`.

Binary Vulkan dan seluruh `lib*.so*` tersedia di `be/vendor/whisper-vulkan/bin/` (diabaikan Git), dibangun dari source whisper.cpp lokal `/home/anton/Koding/ai/stt-cool/.runtime/whisper.cpp-1.9.6` dengan `GGML_VULKAN=ON`. Binary CPU lama tetap tersedia di `be/vendor/whisper-build/bin/`. Untuk build Vulkan baru gunakan opsi CMake `-DGGML_VULKAN=ON -DGGML_CUDA=OFF`, Vulkan headers/loader, dan compiler shader `glslc`; lalu build target `whisper-cli`/`whisper-server` dan salin executable beserta library runtime. Verifikasi tanpa `-np`: log harus menampilkan perangkat Intel dan `using Vulkan0 backend`.

Pada mesin ini model tetap dimuat oleh unit systemd user `~/.config/systemd/user/petung-whisper.service`, yang mendengarkan hanya di `127.0.0.1:18081`. Port 8081 sudah digunakan service lain. Unit memulai `whisper-server --host 127.0.0.1 --port 18081 -m ${WHISPER_MODEL} -l id -t 2 -bs 5 -bo 5`, dengan environment dari `be/.env`, health check `/health` saat startup, dan restart otomatis. `petung-transcribe.service` memiliki `Wants`/`After` ke unit ini. Keduanya enabled saat boot. Model tetap `large-v3-turbo-q5_0`; beam/best-of tetap 5 seperti CLI. Model resident memakai memori terus-menerus (terukur sekitar 1,4 GiB pada cgroup service termasuk buffer/file cache), bukan hanya saat ada request. Restart engine setelah mengganti model/library: `systemctl --user restart petung-whisper`. Untuk kembali ke mode on-demand, set `STT_MODE=cli`, restart backend, lalu disable/stop `petung-whisper` dan hapus dependency unit backend bila tidak dibutuhkan.

Konteks adaptif menghitung durasi dari WAV mono PCM16 16 kHz yang baru dikonversi: 50 posisi encoder per detik, ditambah padding dua detik, dibulatkan ke kelipatan 128, minimal 384 posisi (7,68 detik), dan maksimal 1500 posisi (konteks standar 30 detik). Seluruh audio pendek tetap tercakup; rekaman panjang memakai konteks standar dan segmentasi bawaan Whisper. Pengaturan ini tidak memotong file audio, tetapi panjang konteks dapat memengaruhi hasil/akurasi; validasi dengan rekaman toko. Set `WHISPER_ADAPTIVE_CONTEXT=false` dan restart backend untuk memakai konteks standar kembali.

Secara konsep, backend memanggil `whisper-cli -m /path/model.bin -f /path/audio.wav`: executable berasal dari `WHISPER_BIN`, argumen `-m` berasal dari `WHISPER_MODEL`. Model dipakai bersama kode inferensi dalam executable untuk menghasilkan teks.

Dalam mode sidecar, backend tidak menjalankan `WHISPER_BIN` atau memuat `WHISPER_MODEL` sendiri. Jalankan `whisper-server` secara terpisah dengan argumen model `-m`, kemudian arahkan backend melalui `WHISPER_URL`.

## whisper.cpp dan anggaran RAM

Default menggunakan `STT_MODE=cli`: model dimuat saat ada audio lalu proses berakhir. ffmpeg juga berada di dalam slot STT, maksimal satu proses konversi/inferensi aktif per backend. Mode sidecar memakai model yang terus tinggal di RAM.

Model default adalah **`ggml-large-v3-turbo-q5_0.bin`**, sesuai model pilihan proyek. Gunakan file lokal yang sudah ada dengan mengatur path absolut `WHISPER_MODEL`; tidak perlu menyalin atau mengunduh ulang. Sisa RAM 600 MB tetap perlu dibandingkan dengan peak RSS inferensi: ukuran file model berbeda dari total memori saat berjalan. Antrean satu-satu mencegah model ganda, tetapi bukan hard cap RAM.

Pada mesin development saat ini, model ditemukan di `/home/anton/Koding/ai/stt-cool/models/ggml-large-v3-turbo-q5_0.bin` (574.041.195 bytes). `be/.env` menunjuk file ini dan CLI Vulkan yang dijelaskan di atas. Path ini khusus mesin development; atur kembali jika pindah host.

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

Tuning runtime opsional: `GOMEMLIMIT=64MiB`, `GOGC=50`, `GOMAXPROCS=2`; tambahkan ke environment bila diperlukan. **GOMEMLIMIT adalah soft limit runtime Go, bukan hard cap RSS dan tidak membatasi ffmpeg/Whisper/sidecar.** Gunakan direktori disk sungguhan untuk `TEMP_DIR`; `/tmp` atau folder repo pun bisa berada di tmpfs tergantung host. Upload audio maksimal 8 MiB, durasi audio 60 detik. Audio terlalu panjang ditolak. Maksimal 12 request aktif, 1 STT aktif + 2 menunggu; sisanya mendapat `503` dengan `Retry-After`. Deadline STT mencakup antrean.

File upload dibersihkan pada sukses, error, atau pembatalan request. SIGTERM membatalkan antrean/proses CLI. Setelah SIGKILL/crash, folder `tmp/upload-*` mungkin tertinggal; bersihkan saat server sudah berhenti.

## Verifikasi

```bash
make check # go vet dan go test -race
make build # binary statis, tanpa dependensi modul eksternal
```

Tes mencakup transkripsi dengan executable stub, kontrak respons, file sementara pada sukses/gagal, pembatalan antrean, multipart sidecar, CORS, spesifikasi Swagger, dan 404 untuk endpoint lama. Inferensi model nyata membutuhkan binary/model lokal.

Untuk akses produksi dan development bersamaan, isi `CORS_ORIGIN=https://petung-ai.vercel.app,http://localhost:3000` di `be/.env`, lalu restart backend. Origin dicocokkan persis termasuk skema dan port; jangan tambahkan path atau trailing slash.
