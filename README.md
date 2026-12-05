# Petung AI

Pembukuan suara untuk warung makan (kasir suara, catat seharian, foto struk belanja, laporan laba).

## Struktur repo

| Folder | Isi |
| --- | --- |
| [`frontend/`](frontend/) | Aplikasi web Next.js (PWA). Lihat [frontend/README.md](frontend/README.md). |
| [`be/`](be/) | Backend Go ringan, whisper.cpp lokal + LLM API. Lihat [be/README.md](be/README.md). |
| [`docs/API.md`](docs/API.md) | Kontrak API antara frontend dan backend. |

## Menjalankan frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_MODE=mock|live
npm run dev
```

## Menjalankan backend

```bash
cd be
cp .env.example .env
# Isi path whisper-cli/model dan konfigurasi LLM di .env.
make run
```

API: `http://localhost:8000`. Detail instalasi native, batas RAM, fallback LLM, dan pengujian ada di [be/README.md](be/README.md).

![Kasir](frontend/docs/screenshots/kasir.png)
