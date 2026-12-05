# Petung AI

Pembukuan suara untuk warung makan. Demo: warung makan di Yogyakarta.

| Layar | Fungsi |
| --- | --- |
| **Kasir Suara** (`/`) | Pelanggan menyebut pesanan ("Nasi 2, rendang 1, perkedel 2, kuah gulai 1"), menu dan jumlah terpilih otomatis. Kasir tinggal cek, ubah jumlah, lalu bayar (Tunai/QRIS). `/?demo` mengisi contoh pesanan. |
| **Catat Seharian** (`/owner`, menu "Catat") | Mic menyala seharian. Setiap kalimat penjualan jadi satu catatan dengan harga dari menu. Bisa diubah/dihapus. Konsumsi karyawan dicatat sebagai biaya, tidak ditagih. |
| **Foto Struk Belanja** (`/struk`) | Alur terpisah dari kasir. Foto nota belanja, AI membaca barang dan harga, disimpan sebagai belanja modal (bahan) atau operasional. |
| **Laporan** (`/dashboard`) | Pendapatan vs belanja modal vs operasional vs laba, harian dan mingguan. |

![Kasir](docs/screenshots/kasir.png)

## Menjalankan

```bash
cd frontend
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_MODE=mock|live, NEXT_PUBLIC_API_URL
npm run dev                   # http://localhost:3000
npm run build && npm start    # build produksi (service worker aktif)
```

## API

Semua akses data lewat `src/lib/api/` (interface `PetungApi`).

- `mock` (default): berjalan di browser dengan latensi buatan, data di `localStorage`, berisi menu nasi padang dan riwayat 14 hari.
- `live`: memanggil backend di `NEXT_PUBLIC_API_URL`.

Kontrak endpoint dan JSON: [docs/API.md](../docs/API.md).

Suara: memakai Web Speech API browser (`id-ID`) bila tersedia (Chrome/Edge/Android). Jika tidak, audio direkam lalu dikirim ke `transcribe()`; di mode mock hasilnya contoh kalimat.

## Ringan

- Tanpa library UI/grafik: CSS sendiri, grafik batang SVG buatan sendiri.
- `next/font` dengan subset latin, 2 ketebalan.
- Layar suara, kamera, dan laporan di-`dynamic import` per rute.
- Foto struk diperkecil di browser (maks 1600 px, WebP) sebelum dikirim.
- PWA: manifest + service worker kecil (cache app shell dan aset statis saja).
