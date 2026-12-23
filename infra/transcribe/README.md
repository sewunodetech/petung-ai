# Arsip stt-audio-dataset di Cloudflare R2

Siapkan bucket R2 privat, dengan akses publik dinonaktifkan. Buat kredensial S3 dengan izin **Object Read & Write** khusus bucket tersebut. Di **Settings → Object Lifecycle Rules**, tambahkan aturan **Delete after 30 days** dengan prefiks `stt-audio-dataset/` sebelum mengaktifkan pengumpulan. Retensi dikelola oleh [lifecycle R2](https://developers.cloudflare.com/r2/buckets/object-lifecycles/).

Isi environment server di Vercel atau `frontend/.env.local` dengan format berikut. Bila kredensial memuat karakter khusus URL seperti `@` atau `/`, gunakan percent-encoding pada bagian kredensial.

```dotenv
AUDIO_ARCHIVE_URL=https://<access-key-id>:<secret-access-key>@<account-id>.r2.cloudflarestorage.com/<bucket>
```

Variabel `STT_AUDIO_DATASET_URL` dan `STT_AUDIO_DATASET_TOKEN` dari setup lama bisa dihapus. URL R2 mengandung secret dan hanya untuk environment server.

## Pengumpulan dan pelabelan

Di **Catat → Pengaturan suara → Riwayat suara**, pilih **Kontribusikan rekaman untuk dataset STT**. Pilihan ini tersedia bila sesi Google aktif dan `AUDIO_ARCHIVE_URL` valid. Preferensi berlaku untuk rekaman STT server dari browser itu, termasuk Kasir. Aktifkan hanya dengan persetujuan orang yang direkam.

Next.js mengunggah arsip ke R2 setelah mengirim respons STT ke browser. Klip yang berhasil diproses, termasuk hasil kosong, dapat masuk dataset. Klip yang gagal ditranskripsi, dibuang oleh VAD, atau diproses oleh Web Speech browser tidak masuk dataset. Kegagalan upload tidak menghambat transkripsi.

Setiap objek `stt-audio-dataset/<id>.zip` berisi audio asli dan `metadata.json` yang memuat provider, model bila diketahui, waktu, dan teks perkiraan `hypothesis`. ZIP menyimpan kedua file sekaligus. Kiriman ulang dengan ID yang sama mempertahankan arsip pertama. Unduh arsip dari bucket, tinjau isi rekaman dan teksnya, lalu gunakan klip berlabel terverifikasi untuk pelatihan. Koreksi di Riwayat Suara tidak menimpa arsip. Menonaktifkan kontribusi menghentikan kiriman baru.

## Fallback Whisper di VPS

Installer tunggal untuk Ubuntu/Debian dengan systemd menjalankan Faster Whisper pada CPU dan mengunduh model dari Hugging Face. Simpan skrip `setup-transcribe.sh` di VPS, lalu jalankan perintah berikut.

```bash
sudo bash setup-transcribe.sh
```

Untuk RAM terbatas, gunakan `sudo WHISPER_MODEL=small bash setup-transcribe.sh`. Arahkan Cloudflare Tunnel ke `http://127.0.0.1:8067` dan cek dengan `curl -fsS http://127.0.0.1:8067/healthz`.

```dotenv
TRANSCRIBE_SERVER_URL=https://transcribe.example.com/v1/transcribe
TRANSCRIBE_SERVER_TOKEN=
```

Isi token fallback dengan nilai `SEBUT_TRANSCRIBE_TOKEN` dari `/etc/sebut-transcribe/token.env` bila memakai installer ini. Upload ke R2 berjalan terpisah dari fallback VPS. Bila installer lama sempat membuat arsip di `/var/lib/sebut-transcribe/stt-audio-dataset/`, file lama tetap di disk dan perlu ditinjau atau dibersihkan terpisah.
