# Petung AI — Backend API contract

The frontend talks to the backend only through `frontend/src/lib/api/` (`PetungApi` in `types.ts`).
Two implementations exist:

| `NEXT_PUBLIC_API_MODE` | Implementation | Notes |
| --- | --- | --- |
| `mock` | `frontend/src/lib/api/mock.ts` | Runs in the browser, simulated latency, data in `localStorage`, seeded with 14 days of history |
| `live` (default) | `frontend/src/lib/api/live.ts` | `fetch` to `NEXT_PUBLIC_API_URL` (default `/api`) using the endpoints below |

All money values are integers in rupiah. Timestamps are ISO 8601. Base path: `/v1`.
Next.js serves these routes at `/api/v1/...` on the same origin. The dedicated transcription server must allow CORS from the frontend origin.

The active full-stack implementation lives in `frontend/src/app/api/[...path]/route.ts` and `frontend/src/lib/server/`. It uses remote Turso/libSQL in development and deployment, configured through server-only `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Tables and indexes are initialized automatically. Transaction totals, canonical menu prices, date filters, and WIB reports are validated on the server. Menu data comes from Turso table `menu_items`, initially seeded once from `frontend/src/lib/menu.ts`. Menu reads share a 30-second cache per instance. Transaction creation and item edits refresh prices from the database. Metadata-only edits preserve historical items. Server health is available at `GET /api/healthz`.

The dedicated Go transcription service lives in [`be/`](../be/README.md). Its only application API is `POST /v1/transcribe`. Menu, order/receipt parsing, transactions, and reports are served by Next.js. Go no longer opens SQLite or imports legacy JSON; old database files remain untouched and are not migrated to Turso automatically. `DATA_DIR` and Go's former `LLM_*` settings are unused.

Go also serves `GET /healthz`, interactive Swagger UI at `GET /docs`, and the OpenAPI 3.0.3 specification at `GET /openapi.json`. `GET /` redirects to `/docs`. Swagger assets are embedded locally; the specification covers transcription and health only.

## Types

```ts
LineItem    { menuId?: string; name: string; qty: number; unit?: string; price: number }   // price = unit price
Transaction { id; type: "sale" | "staff_meal" | "belanja_modal" | "operasional"; at; items: LineItem[];
              total; createdAt; source: "kasir" | "voice" | "receipt" | "manual"; note?; transcript?; paymentMethod?: "tunai" | "qris";
              reviewStatus?: "pending" | "confirmed" | "discarded"; batchId?; batchSummary?; catalog?: MenuItem[] }
MenuItem    { id; name; price; category: "nasi" | "lauk" | "sayur" | "minuman" | "tambahan"; aliases: string[] }
```

`staff_meal` (konsumsi karyawan) is a cost, never billed: it counts toward `operasional` in the summary.

## Endpoints

### `GET /v1/menu` → `MenuItem[]`

### `POST /api/v1/transcribe` (Next.js)

Set `TRANSCRIBE_PROVIDER` to `groq`, `deepgram`, `openrouter`, or `server`. Automatic selection uses the first configured option in that order. Keys are server-only (`GROQ_API_KEY`, `DEEPGRAM_API_KEY`, `TRANSCRIBE_API_KEY` for OpenRouter). Explicit Deepgram and OpenRouter require their own keys or return 503. Explicit Groq without a key starts at Deepgram or Go. Groq retries non-Latin speech with `GROQ_RETRY_MODEL` unless `GROQ_HYBRID_RETRY=0`. Deepgram sends raw audio and Nova-3 menu keyterms, defaulting to model `nova-3` and language `id`.

Go uses `TRANSCRIBE_SERVER_URL` (legacy `NEXT_PUBLIC_TRANSCRIBE_URL`) with path `/v1/transcribe` by default. Network failures, invalid responses, 429 and 5xx advance Groq → Deepgram → Go, skipping missing backups. OpenRouter falls back directly to Go. Client cancellation stops fallback. Each attempt with another provider available has 20 seconds within a shared 110-second deadline. The response includes `provider`, `fallback` and `upstreamMs`. Final upstream 429/503 retain their status and Retry-After. Other upstream errors return 502.

`multipart/form-data`, field `audio` (webm/ogg/wav, Indonesian speech).
```json
{ "text": "nasi 2 rendang 1 perkedel 2 kuah gulai 1", "language": "id-ID" }
```
Catat Seharian and Kasir Suara prefer AudioWorklet with mono WAV and a 350 ms pre-roll. Only near-silent outer frames are trimmed before encoding. MediaRecorder is the fallback. VAD waits for 1.2 s of silence, with a 250 ms minimum voiced duration (280 ms in noisy mode). The upload queue keeps recording order with three concurrent slots. Each Hands-Free clip has a 20 s budget including queue time and up to three attempts. Single-shot recordings have 120 s. A partial transcript with rejected segments is flagged for review. Microphone interruptions, upload failures and ambiguous empty transcripts flag the batch for review. The server returns `ignored: true` for clearly identified non-order clips such as a standalone greeting or music tag. Those clips do not mark the batch incomplete. Manual submission waits for pending clips. Partial batches cannot automatically change payment on previous orders. A batch without any text creates no transaction.

Automatic batching waits for speech and uploads to finish. Stop drains the remaining clips before a new session or browser fallback starts. On an interrupted microphone the recorder tries to resume the audio context before signaling capture failure. Hands-Free tries up to two capture restarts, resetting after a minute without restarts.

The Go backend accepts audio uploads up to 8 MiB and 60 seconds by default. It converts audio to 16 kHz mono PCM WAV and serializes conversion/inference. A full queue returns `503` with `Retry-After`.

Recommended browser recording format: WebM/Opus, mono, around 24–32 kbps. Check `MediaRecorder.isTypeSupported()` and fall back to an available browser format. The backend decodes using ffmpeg, so browser-side 16 kHz resampling is unnecessary.

### `GET /healthz` (Go transcription service)

Liveness only: `{ "status": "ok", "sttMode": "cli" }`. Does not probe the Whisper model, binaries, or sidecar availability.

### `POST /v1/orders/parse`
```json
{ "text": "nasi 2 rendang 1 perkedel 2 kuah gulai 1", "context": "kasir" }
```
`context` is `kasir` (cashier screen) or `owner` (Catat Seharian screen). Response:
```json
{
  "kind": "sale",
  "items": [
    { "menuId": "nasi", "name": "Nasi Putih", "qty": 2, "price": 5000 },
    { "menuId": "rendang", "name": "Rendang", "qty": 1, "price": 18000 },
    { "menuId": "perkedel", "name": "Perkedel", "qty": 2, "price": 4000 },
    { "menuId": "kuah-gulai", "name": "Kuah Gulai", "qty": 1, "price": 2000 }
  ],
  "unmatched": []
}
```
`kind` is `staff_meal` when the speaker says it is a staff meal ("makan karyawan ..."). Prices come from the stored menu. The Next.js implementation also returns `total`, computed by the server from canonical menu prices and quantities. The LLM receives menu IDs, names, prices, and aliases in the same parsing request.

### `POST /v1/owner/batches`

Save one voice batch atomically. Send a common `batchId` (1–97 UTF-8 bytes), `at`, `transcript`, active `catalog` and 1–10 `entries`. Each entry contains `type` (sale or staff_meal), `items`, `reviewStatus` (pending or confirmed) and optional `note`, `paymentMethod`, `unmatched` and `batchSummary`. The server sets source to voice and computes totals from the shared catalog.

HTTP 201 returns `{ transactions, replayed }` without catalog snapshots. Retry with the same batch ID after a lost response. If the root or a numbered child already exists, the server returns the saved rows with `replayed: true` even if the new parse has a different number of entries. Check older partially saved batches manually.

### `POST /v1/owner/batches/summarize`

Summarizes one finalized Catat Seharian text batch with the configured server-side model. The browser sends finalized text only; it does not upload or retain audio for this flow.

```json
{
  "batchId": "95a12f2d-1807-42ad-a995-58e3059c5792",
  "text": "tadi nasi dua rendang satu lalu es teh dua",
  "catalog": [{ "id": "nasi", "name": "Nasi Putih", "price": 5000, "category": "nasi", "aliases": ["nasi"], "active": true }]
}
```

Response: `{ "batchId", "summary", "kind", "items", "unmatched" }`. Item IDs and positive integer quantities are validated against the supplied active catalog; names and prices are replaced with catalog values. The endpoint never creates a transaction. The frontend creates one provisional `reviewStatus: "pending"` record with the same `batchId`; repeated creates are idempotent.

### `POST /v1/receipts/parse`
`multipart/form-data`, field `image` (JPEG/WebP, already downscaled to max 1600 px by the client).
```json
{
  "merchant": "Kios Daging Pak Slamet",
  "date": "2026-12-06",
  "items": [
    { "name": "Daging sapi", "qty": 3, "unit": "kg", "price": 138000, "category": "belanja_modal" },
    { "name": "Gas LPG 3 kg", "qty": 1, "unit": "tabung", "price": 22000, "category": "operasional" }
  ],
  "total": 436000
}
```
`total` is the total **written** on the receipt (after tax, service, discount and rounding), never a recomputation; it falls back to the item sum only when no total is readable. The vision prompt asks for each line's printed amount (`lineTotal`), tax/PPN/PB1/service charge/rounding as their own `operasional` lines, discounts as negative lines, `crossedOut` for struck-through lines, and `uncertain` for hard-to-read names. The server drops crossed-out lines, folds discounts into the line above (or the largest line), turns a non-integer unit price into one line of `qty 1` (e.g. `Tahu (3 pcs)`), and when items fall short of the written total adds a `Selisih total struk` `operasional` line marked `uncertain`. Items may carry `uncertain: true`; the UI shows a "perlu dicek" tag and warns when the item sum differs from the written total. `uncertain` is stripped before saving.

Every item carries `category` (`belanja_modal` | `operasional`). The LLM is asked for it; when missing or invalid the server falls back to a keyword heuristic (gas, listrik, plastik, sabun, … → `operasional`, otherwise `belanja_modal`). The frontend lets the owner correct the items, flip each line's category, and set the receipt date (defaulting to today in WIB when unreadable), then saves one `POST /v1/transactions` per non-empty category (`category` is stripped from the stored items). In Next.js, `at` is midnight WIB on the selected receipt date. Server-generated `createdAt` records insertion time independently.

### Transactions
| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/v1/transactions?from=ISO&to=ISO&type=sale` | — | `Transaction[]`, newest first |
| POST | `/v1/transactions` | `Transaction` without `id` (`total` optional, server computes) | `Transaction` |
| PATCH | `/v1/transactions/:id` | partial `Transaction` | `Transaction` |
| DELETE | `/v1/transactions/:id` | — | `204` |

Owner batch transactions carry an active catalog snapshot so the backend can canonicalize configured menu prices during review. Pending and discarded voice records do not count in summaries.

Next.js also supports `GET /v1/transactions?types=belanja_modal,operasional&limit=6`. `types` is a comma-separated list of supported transaction types, used in place of `type`. `limit` is an integer from 1 to 5000. SQL filtering, newest-first ordering, and limiting happen before the response size check. Existing requests without `limit` retain the 5000-record guard.

Next.js transaction responses include immutable server-generated `createdAt`. POST and PATCH reject client-supplied `createdAt`. Existing records use their original `at` as the migration fallback. Transactions are served exclusively by Next.js.

### `GET /v1/summary?range=daily|weekly`
`daily` = last 7 days, one bucket per day. `weekly` = last 2 weeks, one bucket per week.
```json
{
  "range": "daily",
  "buckets": [
    { "label": "Sen", "start": "2026-11-30T00:00:00+07:00", "revenue": 1850000, "belanjaModal": 820000, "operasional": 61000, "profit": 969000 }
  ],
  "totals": { "revenue": 0, "belanjaModal": 0, "operasional": 0, "profit": 0, "saleCount": 0, "staffMeals": 0 }
}
```
`profit = revenue - belanjaModal - operasional`.

## Errors
Non-2xx responses: `{ "error": "pesan" }`. The client surfaces the message as a toast.
