# libSQL lokal Petung

Server `sqld` versi `0.24.32` berjalan sebagai service user `petung-libsql.service`, mendengarkan di `http://127.0.0.1:8082`. Binary Linux x86_64 berasal dari [rilis resmi](https://github.com/tursodatabase/libsql/releases/tag/libsql-server-v0.24.32) dan checksum SHA-256 arsip telah diverifikasi.

Runtime ada di `.local/libsql/` dan diabaikan Git. Database persisten ada di `.local/libsql/data/`. Tabel `transactions`, `migrations`, dan indeks transaksi sudah dibuat mengikuti schema aplikasi. Item transaksi disimpan sebagai array JSON dalam kolom `items`.

## Cloudflare Tunnel dan Vercel

Arahkan tunnel yang dikelola manual ke `http://127.0.0.1:8082`. Endpoint database menggunakan protokol HTTP libSQL, termasuk `/v2/pipeline`. Teruskan path serta header `Authorization` ke server. Hostname tunnel dapat digunakan karena server memakai namespace default.

Kredensial client disimpan di `.local/libsql/client.env` dengan izin file `0600`. File ini berisi `TURSO_DATABASE_URL` lokal dan `TURSO_AUTH_TOKEN`. Untuk Vercel, gunakan URL HTTPS tunnel sebagai nilai `TURSO_DATABASE_URL`, lalu salin nilai `TURSO_AUTH_TOKEN` dari file tersebut ke environment server project. Deploy ulang aplikasi setelah mengubah environment Vercel.

JWT Ed25519 memberi akses baca-tulis pada namespace `default` dan berlaku 90 hari. Server memverifikasi token memakai `.local/libsql/public.pem`. Signing key tersimpan di `.local/libsql/private.pem`. Kedua key dan token berada dalam direktori privat yang diabaikan Git.

## Mengelola service

Jalankan dari akun Linux `anton`.

```bash
systemctl --user status petung-libsql.service
systemctl --user restart petung-libsql.service
systemctl --user stop petung-libsql.service
systemctl --user start petung-libsql.service
journalctl --user -u petung-libsql.service -n 50 --no-pager
```

Service diaktifkan otomatis dengan `Restart=on-failure`. User lingering sudah aktif pada mesin ini. Unit terpasang di `/home/anton/.config/systemd/user/petung-libsql.service` dan menggunakan path checkout saat ini. Setelah checkout dipindah, sesuaikan `WorkingDirectory` dan `ExecStart` pada unit lalu jalankan `systemctl --user daemon-reload`.

## Memperbarui token

Dari root repo, buat ulang token dengan signing key yang sama.

```bash
node infra/libsql/credentials.mjs
```

Perbarui `TURSO_AUTH_TOKEN` di Vercel menggunakan nilai baru dari `.local/libsql/client.env`. Script juga mengisi ulang URL lokal dalam file tersebut. Token lama tetap berlaku sampai masa berlakunya habis. Proses server membaca public key yang sama sehingga penerbitan token baru langsung berlaku.

## Backup

Hentikan service sebelum menyalin seluruh `.local/libsql/data/` ke lokasi backup, lalu hidupkan kembali service. Direktori itu mencakup file database dan WAL yang dikelola libSQL. Laptop, koneksi internet, service database, dan tunnel harus aktif selama demo.

## Verifikasi setup

Koneksi `@libsql/client` sudah diuji untuk membuat tabel, menulis, membaca, dan menghapus tabel uji. Data uji tetap terbaca setelah service direstart. Request anonim dan token invalid ditolak dengan HTTP `401`. Tabel uji sudah dibersihkan.

## Diagnosis `API processing failed LibsqlError`

Log ini hanya menampilkan nama error; periksa `journalctl --user -u petung-libsql.service -n 50 --no-pager` untuk alasan penolakan server. `401 Unauthorized, AuthError(JwtInvalid)` berarti token pada request ditolak oleh server. Pastikan environment Vercel `TURSO_DATABASE_URL` mengarah ke tunnel HTTPS server yang benar dan `TURSO_AUTH_TOKEN` sama dengan nilai di `.local/libsql/client.env`, tanpa tanda kutip tambahan. Terapkan pada environment deployment yang digunakan (Production atau Preview), lalu deploy ulang. Jangan menaruh token dalam log atau Git.

Koneksi lokal dan tunnel yang berhasil dengan token dari file tersebut tidak membuktikan environment deployment sudah cocok. Uji endpoint `/api/v1/menu`, `/api/v1/transactions`, dan `/api/v1/summary` pada deployment setelah memperbarui konfigurasi. Endpoint `/api/healthz` tidak menguji database.
