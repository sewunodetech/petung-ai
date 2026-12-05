# Petung AI — Backend API contract

The frontend talks to the backend only through `frontend/src/lib/api/` (`PetungApi` in `types.ts`).
Two implementations exist:

| `NEXT_PUBLIC_API_MODE` | Implementation | Notes |
| --- | --- | --- |
| `mock` (default) | `frontend/src/lib/api/mock.ts` | Runs in the browser, simulated latency, data in `localStorage`, seeded with 14 days of history |
| `live` | `frontend/src/lib/api/live.ts` | `fetch` to `NEXT_PUBLIC_API_URL` using the endpoints below |

All money values are integers in rupiah. Timestamps are ISO 8601. Base path: `/v1`.
The backend must allow CORS from the frontend origin.

## Types

```ts
LineItem    { menuId?: string; name: string; qty: number; unit?: string; price: number }   // price = unit price
Transaction { id; type: "sale" | "staff_meal" | "belanja_modal" | "operasional"; at; items: LineItem[];
              total; source: "kasir" | "voice" | "receipt" | "manual"; note?; transcript?; paymentMethod?: "tunai" | "qris" }
MenuItem    { id; name; price; category: "nasi" | "lauk" | "sayur" | "minuman" | "tambahan"; aliases: string[] }
```

`staff_meal` (konsumsi karyawan) is a cost, never billed: it counts toward `operasional` in the summary.

## Endpoints

### `GET /v1/menu` → `MenuItem[]`

### `POST /v1/transcribe`
`multipart/form-data`, field `audio` (webm/ogg/wav, Indonesian speech).
```json
{ "text": "nasi 2 rendang 1 perkedel 2 kuah gulai 1", "language": "id-ID" }
```
In the demo, browsers with the Web Speech API transcribe locally and skip this call.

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
`kind` is `staff_meal` when the speaker says it is a staff meal ("makan karyawan ..."). Prices come from the stored menu.

### `POST /v1/receipts/parse`
`multipart/form-data`, field `image` (JPEG/WebP, already downscaled to max 1600 px by the client).
```json
{
  "merchant": "Kios Daging Pak Slamet",
  "date": "2026-12-06",
  "items": [{ "name": "Daging sapi", "qty": 3, "unit": "kg", "price": 138000 }],
  "total": 414000
}
```
The frontend lets the owner correct the items, then saves them with `POST /v1/transactions` as `belanja_modal`.

### Transactions
| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/v1/transactions?from=ISO&to=ISO&type=sale` | — | `Transaction[]`, newest first |
| POST | `/v1/transactions` | `Transaction` without `id` (`total` optional, server computes) | `Transaction` |
| PATCH | `/v1/transactions/:id` | partial `Transaction` | `Transaction` |
| DELETE | `/v1/transactions/:id` | — | `204` |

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
