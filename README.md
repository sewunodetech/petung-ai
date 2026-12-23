<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.svg" />
  <img src="docs/media/logo-light.svg" alt="Sebut AI" width="320" />
</picture>

### Pembukuan warung cukup diucapkan.

Asisten kasir suara dan pembukuan otomatis untuk warung makan Indonesia.

<a href="https://www.sebut.id"><img src="https://img.shields.io/badge/Coba_langsung-sebut.id-F04556?style=for-the-badge" alt="Coba langsung" /></a>

<img src="https://img.shields.io/badge/Next.js-16-111?style=flat-square&logo=nextdotjs" alt="Next.js 16" />
<img src="https://img.shields.io/badge/React-19-F04556?style=flat-square&logo=react&logoColor=white" alt="React 19" />
<img src="https://img.shields.io/badge/TypeScript-F04556?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
<img src="https://img.shields.io/badge/PWA-ready-F04556?style=flat-square&logo=pwa&logoColor=white" alt="PWA" />
<img src="https://img.shields.io/badge/Turso-libSQL-111?style=flat-square&logo=turso" alt="Turso" />

</div>

## Video demo

<div align="center">
<a href="https://www.youtube.com/watch?v=fkwj6wpjk9A"><img src="docs/media/demo-thumbnail.jpg" alt="Tonton video demo Sebut AI di YouTube" width="640" /></a>

<sub>Klik cuplikan untuk menonton video demo lengkap (45 detik).</sub>
</div>

## Masalahnya

Di warung nasi padang yang ramai saat jam makan siang, tangan pemilik sibuk menyendok rendang, membungkus, dan menerima uang. Pesanan seperti *"nasi rendang dua, telur balado satu, es teh tiga"* jarang sempat dicatat. Nota belanja pasar menumpuk di laci. Di akhir hari, pemilik hanya tahu isi laci uang, bukan laba sebenarnya.

**Sebut AI** membuat pencatatan cukup dengan bicara dan memotret. Coba langsung di [sebut.id](https://www.sebut.id).

## Fitur

| | Fitur | Yang dilakukan |
| --- | --- | --- |
| 🎙️ | **Kasir Suara** | Ucapkan pesanan, Sebut mencocokkan dengan menu, menghitung total, dan mencatat metode bayar tunai atau QRIS. |
| 🗓️ | **Catat Seharian** | Mikrofon tetap menyala sepanjang hari. Obrolan dipilah otomatis menjadi transaksi untuk ditinjau sebelum disimpan. |
| 🧾 | **Foto Struk** | Foto nota belanja, item dan tanggal diekstrak lalu dikelompokkan sebagai belanja modal atau operasional, termasuk pajak. |
| 📊 | **Dashboard** | Omzet, biaya, laba, dan rincian pembayaran harian dalam zona WIB. |

<div align="center">
<img src="docs/media/kasir.png" alt="Kasir Suara" width="200" />
<img src="docs/media/owner.png" alt="Catat Seharian" width="200" />
<img src="docs/media/struk.png" alt="Foto Struk" width="200" />
<img src="docs/media/laporan.png" alt="Dashboard laporan" width="200" />
</div>

## Cara kerja

```mermaid
flowchart LR
    A["🎙️ Suara pemilik"] --> B["Groq Whisper<br/>large-v3-turbo"]
    B --> C["DeepSeek LLM<br/>parsing pesanan"]
    P["🧾 Foto struk"] --> V["DeepSeek Vision<br/>ekstraksi nota"]
    M[("Menu<br/>Turso")] --> C
    C --> R{"Tinjau &amp;<br/>konfirmasi"}
    V --> R
    R --> T[("Transaksi<br/>Turso")]
    T --> D["📊 Dashboard<br/>laba harian"]

    classDef coral fill:#F04556,stroke:#F04556,color:#fff
    class C,V,R coral
```

## Teknologi

| Lapisan | Pilihan |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript, PWA |
| Backend | Next.js API routes (`/api/v1/...`) |
| Database | Turso (libSQL) |
| AI | DeepSeek LLM dan vision, Groq Whisper `large-v3-turbo` untuk speech-to-text |
| Fallback STT | Service Go opsional di [`be/`](be/) dengan whisper.cpp |

## Menjalankan secara lokal

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Isi variabel berikut di `.env.local` (lihat [`frontend/.env.example`](frontend/.env.example) untuk keterangannya):

| Variabel | Kegunaan |
| --- | --- |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Koneksi database Turso |
| `LLM_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_VISION` | Endpoint LLM (OpenAI-compatible) |
| `LLM_FALLBACK_*` | LLM cadangan, opsional |
| `TRANSCRIBE_PROVIDER`, `GROQ_API_KEY`, `DEEPGRAM_API_KEY`, `TRANSCRIBE_API_KEY` | Groq → Deepgram → server Go. OpenRouter tersedia sebagai alternatif |
| `TRANSCRIBE_SERVER_URL` | Service transkripsi Go, opsional |
| `TRANSCRIBE_SERVER_TOKEN` | Token Whisper VPS standalone, bila dipakai |
| `AUDIO_ARCHIVE_URL` | Bucket R2 privat untuk klip yang diizinkan untuk pelatihan. Lihat [setup arsip](infra/transcribe/README.md) |

Dokumentasi lebih lanjut: [frontend/README.md](frontend/README.md), [be/README.md](be/README.md), dan [docs/API.md](docs/API.md).

## Tim

Dibuat oleh **Tim Altrai**.

<div align="center"><sub>Sebut AI · Hitung warung, cukup dengan suara.</sub></div>
