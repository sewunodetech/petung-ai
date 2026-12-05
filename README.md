# Petung AI

Pembukuan suara untuk warung makan (kasir suara, catat seharian, foto struk belanja, laporan laba).

## Struktur repo

| Folder | Isi |
| --- | --- |
| [`frontend/`](frontend/) | Aplikasi full-stack Next.js, PWA, API, Turso, dan LLM. Lihat [frontend/README.md](frontend/README.md). |
| [`be/`](be/) | Implementasi Go yang tersedia terpisah, termasuk transkripsi whisper.cpp. Lihat [be/README.md](be/README.md). |
| [`docs/API.md`](docs/API.md) | Kontrak API antara frontend dan backend. |

## Menjalankan frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # isi konfigurasi LLM dan database
npm run dev
```

API Next.js tersedia pada origin yang sama melalui `/api/v1/...`. Database memakai Turso/libSQL remote saat development dan deployment. Isi `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` dalam env. Transkripsi audio fallback dikirim langsung ke `NEXT_PUBLIC_TRANSCRIBE_URL`.

## Menjalankan backend Go terpisah

```bash
cd be
cp .env.example .env
# Isi path whisper-cli/model dan konfigurasi LLM di .env.
make run
```

API: `http://localhost:8000`. Detail instalasi native, batas RAM, fallback LLM, dan pengujian ada di [be/README.md](be/README.md).

![Kasir](frontend/docs/screenshots/kasir.png)
