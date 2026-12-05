# Petung AI

Pembukuan suara untuk warung makan (kasir suara, mode owner sibuk, foto struk belanja, laporan laba).

## Struktur repo

| Folder | Isi |
| --- | --- |
| [`frontend/`](frontend/) | Aplikasi web Next.js (PWA). Lihat [frontend/README.md](frontend/README.md). |
| `backend/` | Backend Go (menyusul). |
| [`docs/API.md`](docs/API.md) | Kontrak API antara frontend dan backend. |

## Menjalankan frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_MODE=mock|live
npm run dev
```

![Kasir](frontend/docs/screenshots/kasir.png)
