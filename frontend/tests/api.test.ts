import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile, rm } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { getMenu } from "../src/lib/server/menu";
import { receiptTimestamp } from "../src/lib/date";
import { createClient } from "@libsql/client";
import { database, migrateCreatedAt } from "../src/lib/server/db";
import { summarize } from "../src/lib/server/store";
import { localStoreContext } from "../src/lib/server/tenancy";
import { timeKey } from "../src/lib/server/validation";
import type { Transaction } from "../src/lib/api/types";
import { liveApi } from "../src/lib/api/live";

const folder = mkdtempSync(path.join(tmpdir(), "petung-next-"));
Object.assign(process.env, { NODE_ENV: "test" });
process.env.TURSO_DATABASE_URL = `file:${folder}/petung.db`;
const servers: Server[] = [];
after(async () => {
  (await database()).close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  // Windows can briefly keep the SQLite file locked after close().
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("LLM") || key === "NEXT_PUBLIC_TRANSCRIBE_URL") delete process.env[key];
});

async function provider(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}
function completion(res: ServerResponse, value: unknown) {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) }, finish_reason: "stop" }] }));
}
async function call(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", endpoint: string, body?: unknown) {
  const req = new Request(`http://localhost/api/${endpoint}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
  return { GET, POST, PUT, PATCH, DELETE }[method](req, { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
}
const sale = { type: "sale", at: "2026-12-05T12:00:00+07:00", source: "voice", items: [{ menuId: "nasi", qty: 2, price: 1, name: "wrong" }], total: 1 };

test("native API persists canonical transactions in real SQLite and supports CRUD", async () => {
  assert.equal((await call("GET", "v1/menu")).status, 200);
  const created = await call("POST", "v1/transactions", sale);
  assert.equal(created.status, 201);
  const tx = await created.json();
  assert.equal(tx.total, 10000);
  assert.equal(tx.items[0].name, "Nasi Putih");
  assert.match(tx.id, /^[a-f0-9]{32}$/);
  const header = await readFile(path.join(folder, "petung.db"));
  assert.equal(header.subarray(0, 16).toString(), "SQLite format 3\0");
  const list = await (await call("GET", "v1/transactions?type=sale")).json();
  assert.equal(list[0].id, tx.id);
  const changed = await call("PATCH", `v1/transactions/${tx.id}`, { items: [{ menuId: "nasi", qty: 3 }] });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).total, 15000);
  const invalid = await call("PATCH", `v1/transactions/${tx.id}`, { items: [] });
  assert.equal(invalid.status, 400);
  assert.equal((await (await call("GET", "v1/transactions")).json())[0].total, 15000);
  assert.equal((await call("DELETE", `v1/transactions/${tx.id}`)).status, 204);
  assert.equal((await call("DELETE", `v1/transactions/${tx.id}`)).status, 404);
});

test("filters preserve timezone and nanosecond boundaries", async () => {
  const first = await (await call("POST", "v1/transactions", sale)).json();
  const second = await (await call("POST", "v1/transactions", { ...sale, at: "2026-12-05T05:00:00.000000001Z" })).json();
  const list = await (await call("GET", "v1/transactions?from=2026-12-05T05:00:00Z&to=2026-12-05T05:00:00.000000001Z")).json();
  assert.deepEqual(list.map((row: { id: string }) => row.id), [first.id]);
  assert.equal(timeKey(sale.at), "2026-12-05T05:00:00.000000000Z");
  await call("DELETE", `v1/transactions/${first.id}`);
  await call("DELETE", `v1/transactions/${second.id}`);
});

test("summary uses WIB day boundaries and staff meal costs", async () => {
  const txs = [];
  for (const [type, at] of [["sale", "2026-12-05T16:59:59Z"], ["staff_meal", "2026-12-05T17:00:00Z"], ["belanja_modal", "2026-12-06T00:00:00Z"]]) {
    txs.push(await (await call("POST", "v1/transactions", { ...sale, type, at })).json());
  }
  const summary = await summarize(await localStoreContext(), "daily", new Date("2026-12-06T05:00:00Z"));
  assert.equal(summary.buckets[5].revenue, 10000);
  assert.equal(summary.buckets[6].start, "2026-12-06T00:00:00+07:00");
  assert.equal(summary.buckets[6].operasional, 10000);
  assert.equal(summary.totals.staffMeals, 10000);
  assert.equal(summary.totals.profit, -10000);
  assert.equal(summary.totals.saleCount, 1);
  const weekly = await summarize(await localStoreContext(), "weekly", new Date("2026-12-06T05:00:00Z"));
  assert.equal(weekly.buckets.length, 2);
  assert.equal(weekly.totals.profit, -10000);
  for (const tx of txs) await call("DELETE", `v1/transactions/${tx.id}`);
});

test("simultaneous patches retain independent updates", async () => {
  const tx = await (await call("POST", "v1/transactions", sale)).json();
  const responses = await Promise.all([
    call("PATCH", `v1/transactions/${tx.id}`, { note: "saved" }),
    call("PATCH", `v1/transactions/${tx.id}`, { transcript: "nasi dua" }),
  ]);
  for (const response of responses) assert.equal(response.status, 200, await response.text());
  const saved = (await (await call("GET", "v1/transactions")).json())[0];
  assert.equal(saved.note, "saved");
  assert.equal(saved.transcript, "nasi dua");
  await call("DELETE", `v1/transactions/${tx.id}`);
});

test("validation rejects unknown fields, null patches, invalid dates and origins", async () => {
  for (const body of [{ ...sale, extra: true }, { ...sale, at: "2026-02-30T00:00:00Z" }, { ...sale, items: [{ name: "x", qty: -1, price: 10 }] }]) {
    assert.equal((await call("POST", "v1/transactions", body)).status, 400);
  }
  assert.equal((await call("GET", "v1/transactions?type=nope")).status, 400);
  assert.equal((await call("GET", "v1/summary?range=nope")).status, 400);
  assert.equal((await call("GET", "missing")).status, 404);
  assert.equal((await call("POST", "v1/menu", {})).status, 405);
  const req = new Request("http://localhost/api/v1/transactions", { method: "POST", headers: { Origin: "https://other.test" }, body: JSON.stringify(sale) });
  assert.equal((await POST(req, { params: Promise.resolve({ path: ["v1", "transactions"] }) })).status, 403);
});

test("LLM retries 429 and falls back with menu prices and schema validation", async () => {
  let calls = 0;
  process.env.LLM_URL = await provider((_req, res) => { calls++; res.writeHead(429); res.end(); });
  process.env.LLM_MODEL = "test";
  process.env.LLM_FALLBACK_URL = await provider((_req, res) => completion(res, { kind: "sale", items: [{ menuId: "nasi", qty: 2, price: 1 }], unmatched: [] }));
  process.env.LLM_FALLBACK_MODEL = "test";
  const result = await call("POST", "v1/orders/parse", { text: "nasi dua", context: "kasir" });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).items[0].price, 5000);
  assert.equal(calls, 2);
  process.env.LLM_URL = await provider((_req, res) => completion(res, { kind: "sale", items: [{ menuId: "invented", qty: 1 }], unmatched: [] }));
  assert.equal((await call("POST", "v1/orders/parse", { text: "nasi dua", context: "owner" })).status, 200);
});

test("LLM returns configuration errors and bounds network timeouts", async () => {
  const input = { text: "nasi dua", context: "kasir" };
  assert.equal((await call("POST", "v1/orders/parse", input)).status, 503);
  process.env.LLM_URL = await provider(() => {});
  process.env.LLM_MODEL = "test";
  process.env.LLM_TIMEOUT_MS = "20";
  const started = Date.now();
  assert.equal((await call("POST", "v1/orders/parse", input)).status, 502);
  assert(Date.now() - started < 1000);
});

test("receipt extraction uses vision provider and keeps the written total", async () => {
  let textCalls = 0;
  process.env.LLM_URL = await provider((_req, res) => { textCalls++; res.end(); });
  process.env.LLM_MODEL = "text";
  process.env.LLM_FALLBACK_URL = await provider((_req, res) => completion(res, {
    merchant: "Toko", date: "2026-12-05", items: [{ name: "Beras", qty: 3, unit: "kg", lineTotal: 45000 }, { name: "Gas LPG 3 kg", qty: 1, price: 22000 }, { name: "Plastik", qty: 1, lineTotal: 5000, category: "belanja_modal" }, { name: "Telur", qty: 1, lineTotal: 9000, crossedOut: true }, { name: "PB1 10%", qty: 1, lineTotal: 7200, category: "operasional" }], total: 79200,
  }));
  process.env.LLM_FALLBACK_MODEL = "vision";
  process.env.LLM_FALLBACK_VISION = "true";
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array([255, 216, 255, 0])], { type: "image/jpeg" }), "receipt.jpg");
  const req = new Request("http://localhost/api/v1/receipts/parse", { method: "POST", body: form });
  const res = await POST(req, { params: Promise.resolve({ path: ["v1", "receipts", "parse"] }) });
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.total, 79200);
  assert.deepEqual(body.items.map((i: { name: string }) => i.name), ["Beras", "Gas LPG 3 kg", "Plastik", "PB1 10%"]);
  assert.deepEqual(body.items.map((i: { category: string }) => i.category), ["belanja_modal", "operasional", "belanja_modal", "operasional"]);
  assert.equal(textCalls, 0);
});

test("transcribe route: groq by default, server fallback without key, 429 passthrough", async () => {
  const { handleTranscribe, resolveProvider, GROQ_URL, GROQ_PROMPT, cleanTranscript } = await import("../src/lib/server/transcribe");
  const form = () => { const f = new FormData(); f.append("audio", new Blob(["recorded audio"], { type: "audio/webm" }), "audio.webm"); return new Request("http://x/api/v1/transcribe", { method: "POST", body: f }); };
  const calls: Array<{ url: string; auth: string | null; fields: Record<string, string> }> = [];
  const fetcher = (respond: () => Response) => (async (url: string, init?: RequestInit) => {
    const fields: Record<string, string> = {};
    for (const [k, v] of (init!.body as FormData).entries()) fields[k] = typeof v === "string" ? v : `blob:${(v as File).name}`;
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), fields });
    return respond();
  }) as typeof fetch;
  const okJson = (text: string) => () => Response.json({ text });

  assert.deepEqual(resolveProvider({ GROQ_API_KEY: "k" } as Record<string, string>).provider, "groq");
  assert.deepEqual(resolveProvider({ TRANSCRIBE_PROVIDER: "server", GROQ_API_KEY: "k", NEXT_PUBLIC_TRANSCRIBE_URL: "trs.example/v1/transcribe" } as Record<string, string>),
    { provider: "server", fallback: false, serverUrl: "https://trs.example/v1/transcribe" });

  let res = await handleTranscribe(form(), { GROQ_API_KEY: "gsk_test" } as Record<string, string>, fetcher(okJson(" Nasi 2, rendang 1. ")));
  assert.equal(res.status, 200);
  assert.deepEqual({ ...(await res.json()), upstreamMs: 0 }, { text: "Nasi 2, rendang 1.", language: "id-ID", provider: "groq", fallback: false, upstreamMs: 0 });
  assert.equal(calls[0].url, GROQ_URL);
  assert.equal(calls[0].auth, "Bearer gsk_test");
  assert.deepEqual(calls[0].fields, { file: "blob:audio.webm", model: "whisper-large-v3-turbo", language: "id", response_format: "verbose_json", temperature: "0", prompt: GROQ_PROMPT });

  res = await handleTranscribe(form(), { NEXT_PUBLIC_TRANSCRIBE_URL: "trs.example/v1/transcribe" } as Record<string, string>, fetcher(okJson("es teh")));
  const body = await res.json();
  assert.equal(body.provider, "server");
  assert.equal(body.fallback, true);
  assert.equal(calls[1].url, "https://trs.example/v1/transcribe");
  assert.equal(calls[1].auth, null);
  assert.deepEqual(calls[1].fields, { audio: "blob:audio.webm" });

  res = await handleTranscribe(form(), { GROQ_API_KEY: "gsk_test" } as Record<string, string>,
    fetcher(() => new Response("{}", { status: 429, headers: { "retry-after": "7" } })));
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "7");

  // When Groq fails (429/5xx) and a local/backup server URL is set, fall back automatically.
  let attempt = 0;
  res = await handleTranscribe(
    form(),
    { GROQ_API_KEY: "gsk_test", TRANSCRIBE_SERVER_URL: "http://127.0.0.1:8000" } as Record<string, string>,
    fetcher(() => (++attempt === 1 ? new Response("{}", { status: 429 }) : Response.json({ text: "bakso urat 2" }))),
  );
  assert.equal(res.status, 200);
  const fallbackBody = await res.json();
  assert.equal(fallbackBody.text, "bakso urat 2");
  assert.equal(fallbackBody.provider, "server");
  assert.equal(fallbackBody.fallback, true);
  assert.equal(calls[calls.length - 1].url, "http://127.0.0.1:8000/v1/transcribe");

  res = await handleTranscribe(form(), { GROQ_API_KEY: "gsk_test" } as Record<string, string>, fetcher(okJson(" Terima kasih telah menonton!")));
  assert.equal((await res.json()).text, "");

  // Verbose JSON acoustic filter drops music/noise segments & flags borderline low-confidence clips.
  res = await handleTranscribe(
    form(),
    { GROQ_API_KEY: "gsk_test" } as Record<string, string>,
    fetcher(() => Response.json({
      text: "♪ cinta satu malam ♪ Nasi 2 rendang 1",
      segments: [
        { text: "♪ cinta satu malam ♪", no_speech_prob: 0.78, avg_logprob: -0.9, compression_ratio: 1.2 },
        { text: "Nasi 2 rendang 1", no_speech_prob: 0.12, avg_logprob: -0.75, compression_ratio: 1.1 },
      ],
    })),
  );
  const noisyBody = await res.json();
  assert.equal(noisyBody.text, "Nasi 2 rendang 1");
  assert.equal(noisyBody.droppedSegments, 1);
  assert.equal(noisyBody.lowConfidence, true);
  assert.equal(cleanTranscript("[Musik] Warung makan: nasi putih, rendang."), "");

  assert.equal(cleanTranscript(" Terima kasih."), "");
  assert.equal(cleanTranscript("Sampai jumpa di video berikutnya."), "");
  assert.equal(cleanTranscript("Nasi 2, rendang 1. Terima kasih."), "Nasi 2, rendang 1.");
  assert.equal(cleanTranscript("Nasi 2, rendang 1. Nasi 2, rendang 1."), "Nasi 2, rendang 1.");
  assert.equal(cleanTranscript("nasi dua rendang satu nasi dua rendang satu"), "nasi dua rendang satu");
  assert.equal(cleanTranscript("Es teh 2, terima kasih ya bu"), "Es teh 2, terima kasih ya bu");
  assert.equal(cleanTranscript("Teh teh teh"), "Teh teh teh");

  res = await handleTranscribe(new Request("http://x", { method: "POST", body: new FormData() }), {} as Record<string, string>, fetcher(okJson("")));
  assert.equal(res.status, 400);

  // Cross-origin & cross-site requests are rejected before reading the audio stream.
  const crossOriginReq = new Request("https://petung.example/api/v1/transcribe", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
    body: new FormData(),
  });
  assert.equal((await handleTranscribe(crossOriginReq, {} as Record<string, string>, fetcher(okJson("")))).status, 403);

  const crossSiteReq = new Request("https://petung.example/api/v1/transcribe", {
    method: "POST",
    headers: { "Sec-Fetch-Site": "cross-site" },
    body: new FormData(),
  });
  assert.equal((await handleTranscribe(crossSiteReq, {} as Record<string, string>, fetcher(okJson("")))).status, 403);
});

test("database menu drives LLM context, cached parsing, and fresh checkout prices", async () => {
  const db = await database();
  const ctx = await localStoreContext();
  await db.execute({
    sql: "INSERT INTO store_menu_items (store_id,id,user_id,name,price,category,aliases,position) VALUES (?,?,?,?,?,?,?,?)",
    args: [ctx.storeId, "soto-test", ctx.userId, "Soto Ayam", 7000, "lauk", JSON.stringify(["soto", "soto ayam"]), 100],
  });
  try {
    const loading = getMenu(ctx, { fresh: true });
    assert.equal(loading, getMenu(ctx, { fresh: true }), "concurrent loads must share one query");
    await loading;
    const menu = await (await call("GET", "v1/menu")).json();
    assert.equal(menu.find((item: { id: string }) => item.id === "soto-test").price, 7000);
    await db.execute("UPDATE store_menu_items SET price=7500 WHERE store_id='local' AND id='soto-test'");
    let providerCalls = 0;
    process.env.LLM_URL = await provider(async (req, res) => {
      providerCalls++;
      let body = "";
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      assert(payload.messages[0].content.includes('"id":"soto-test"'));
      assert(payload.messages[0].content.includes('"price":7000'));
      assert(payload.messages[0].content.includes('"aliases":["soto","soto ayam"]'));
      completion(res, { kind: "sale", items: [{ menuId: "soto-test", name: "wrong", qty: 2, price: 1 }], total: 1, unmatched: [] });
    });
    process.env.LLM_MODEL = "test";
    const parsedResponse = await call("POST", "v1/orders/parse", { text: "soto dua", context: "kasir" });
    assert.equal(parsedResponse.status, 200);
    const parsed = await parsedResponse.json();
    assert.equal(providerCalls, 1);
    assert.equal(parsed.items[0].name, "Soto Ayam");
    assert.equal(parsed.total, 14000);
    const savedResponse = await call("POST", "v1/transactions", { ...sale, items: parsed.items, total: parsed.total });
    assert.equal(savedResponse.status, 201);
    const saved = await savedResponse.json();
    assert.equal(saved.total, 15000, "checkout must refresh prices even while parsing cache is warm");
    assert.equal(saved.items[0].price, 7500);
    await db.execute("DELETE FROM store_menu_items WHERE id='soto-test'");
    const patched = await call("PATCH", `v1/transactions/${saved.id}`, { note: "Harga historis" });
    assert.equal(patched.status, 200);
    assert.equal((await patched.json()).total, 15000, "metadata edits must preserve historical items after menu deletion");
    await call("DELETE", `v1/transactions/${saved.id}`);
  } finally {
    await db.execute("DELETE FROM store_menu_items WHERE id='soto-test'");
    await getMenu(ctx, { fresh: true });
  }
});

test("menu cache expires after 30 seconds and recovers from a failed refresh", async () => {
  const db = await database();
  const ctx = await localStoreContext();
  const original = await getMenu(ctx, { fresh: true });
  const now = Date.now;
  try {
    await db.execute("UPDATE store_menu_items SET price=6500 WHERE store_id='local' AND id='nasi'");
    assert.equal(await getMenu(ctx), original);
    Date.now = () => now() + 30001;
    const refreshed = await getMenu(ctx);
    assert.equal(refreshed.find((item) => item.id === "nasi")?.price, 6500);
    Date.now = now;
    await db.execute("ALTER TABLE store_menu_items RENAME TO menu_temporarily_unavailable");
    await assert.rejects(getMenu(ctx, { fresh: true }));
    await db.execute("ALTER TABLE menu_temporarily_unavailable RENAME TO store_menu_items");
    assert.equal((await getMenu(ctx, { fresh: true })).find((item) => item.id === "nasi")?.price, 6500);
  } finally {
    Date.now = now;
    await db.execute("UPDATE store_menu_items SET price=5000 WHERE store_id='local' AND id='nasi'");
    await getMenu(ctx, { fresh: true });
  }
});


test("receipt business dates drive WIB reports while server insertion time remains immutable", async () => {
  const before = Date.now();
  const response = await call("POST", "v1/transactions", {
    ...sale, type: "belanja_modal", source: "receipt", at: receiptTimestamp("2026-12-04"),
  });
  assert.equal(response.status, 201);
  const tx = await response.json();
  assert.equal(tx.at, "2026-12-04T00:00:00+07:00");
  assert(Date.parse(tx.createdAt) >= before && Date.parse(tx.createdAt) <= Date.now());
  const summary = await summarize(await localStoreContext(), "daily", new Date("2026-12-05T05:00:00Z"));
  assert.equal(summary.buckets[5].belanjaModal, 10000);
  assert.equal(summary.buckets[6].belanjaModal, 0);
  const changed = await call("PATCH", `v1/transactions/${tx.id}`, { at: receiptTimestamp("2026-12-03") });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).createdAt, tx.createdAt);
  assert.equal((await call("POST", "v1/transactions", { ...sale, createdAt: "2000-01-01T00:00:00Z" })).status, 400);
  assert.equal((await call("PATCH", `v1/transactions/${tx.id}`, { createdAt: "2000-01-01T00:00:00Z" })).status, 400);
  await call("DELETE", `v1/transactions/${tx.id}`);
});

test("created_at migration preserves historical transactions and can run again", async () => {
  const db = createClient({ url: `file:${folder}/legacy.db` });
  try {
    await db.executeMultiple(`CREATE TABLE transactions (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, at TEXT NOT NULL, at_utc TEXT NOT NULL,
      items TEXT NOT NULL, total INTEGER NOT NULL, source TEXT NOT NULL,
      note TEXT NOT NULL, transcript TEXT NOT NULL, payment_method TEXT NOT NULL
    ); CREATE TABLE migrations (name TEXT PRIMARY KEY);`);
    await db.execute({
      sql: "INSERT INTO transactions VALUES (?,?,?,?,?,?,?,?,?,?)",
      args: ["old", "sale", sale.at, timeKey(sale.at), JSON.stringify(sale.items), 10000, "voice", "", "", ""],
    });
    await migrateCreatedAt(db);
    const first = (await db.execute("SELECT * FROM transactions")).rows[0];
    assert.equal(first.created_at, sale.at);
    assert.equal(first.at, sale.at);
    assert.equal(first.total, 10000);
    await db.execute("UPDATE transactions SET created_at='2026-12-05T10:00:00Z'");
    await migrateCreatedAt(db);
    const second = (await db.execute("SELECT * FROM transactions")).rows[0];
    assert.equal(second.created_at, "2026-12-05T10:00:00Z");
    assert.equal((await db.execute("SELECT count(*) AS count FROM migrations WHERE name='transaction_created_at_v1'")).rows[0].count, 1);
  } finally { db.close(); }
});

test("expense limit applies in SQL before the response size guard", async () => {
  const db = await database();
  await db.execute({
    sql: `WITH RECURSIVE sequence(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM sequence WHERE n<6000)
      INSERT INTO transactions (id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at,store_id,user_id)
      SELECT printf('%032x',1000000+n), CASE WHEN n%2=0 THEN 'belanja_modal' ELSE 'operasional' END,
        strftime('%Y-%m-%dT%H:%M:%SZ','2026-12-01','+'||n||' seconds'),
        strftime('%Y-%m-%dT%H:%M:%S.000000000Z','2026-12-01','+'||n||' seconds'),
        ?,5000,'receipt','recent-expense-fixture',printf('%0600d',0),'','2026-12-05T00:00:00Z','local',''
      FROM sequence`,
    args: [JSON.stringify([{ name: "Beras", qty: 1, price: 5000 }])],
  });
  const recentSale = await (await call("POST", "v1/transactions", { ...sale, at: "2030-01-01T00:00:00Z" })).json();
  try {
    assert.equal((await call("GET", "v1/transactions")).status, 400);
    const response = await call("GET", "v1/transactions?types=belanja_modal,operasional&limit=6");
    assert.equal(response.status, 200);
    const recent = await response.json();
    assert.equal(recent.length, 6);
    assert.deepEqual(recent.map((row: Transaction) => row.id), Array.from({ length: 6 }, (_, i) => (1006000-i).toString(16).padStart(32,"0")));
    assert(recent.every((row: Transaction) => row.type === "belanja_modal" || row.type === "operasional"));
    const legacy = await call("GET", "v1/transactions?type=sale");
    assert.equal(legacy.status, 200);
    assert.equal((await legacy.json())[0].id, recentSale.id);
    for (const query of ["limit=0", "limit=-1", "limit=6.5", "limit=5001", "limit=", "types=", "types=sale,nope", "type=sale&types=sale"]) {
      assert.equal((await call("GET", `v1/transactions?${query}`)).status, 400, query);
    }
  } finally {
    await db.execute("DELETE FROM transactions WHERE note='recent-expense-fixture'");
    await call("DELETE", `v1/transactions/${recentSale.id}`);
  }
});


test("receipts on the same business date show the newest insertion first", async () => {
  const db = await database();
  const first = await (await call("POST", "v1/transactions", { ...sale, type: "operasional", at: receiptTimestamp("2026-12-04") })).json();
  const second = await (await call("POST", "v1/transactions", { ...sale, type: "operasional", at: receiptTimestamp("2026-12-04") })).json();
  try {
    await db.execute({ sql: "UPDATE transactions SET created_at=? WHERE id=?", args: ["2026-12-05T08:00:00.000Z", first.id] });
    await db.execute({ sql: "UPDATE transactions SET created_at=? WHERE id=?", args: ["2026-12-05T09:00:00.000Z", second.id] });
    const response = await call("GET", "v1/transactions?types=belanja_modal,operasional&limit=1");
    assert.equal(response.status, 200);
    assert.equal((await response.json())[0].id, second.id);
  } finally {
    await call("DELETE", `v1/transactions/${first.id}`);
    await call("DELETE", `v1/transactions/${second.id}`);
  }
});

test("receipt lines split into one transaction per category", async () => {
  const { splitReceipt, guessReceiptCategory } = await import("../src/lib/receipt");
  assert.equal(guessReceiptCategory("Sabun cuci piring"), "operasional");
  assert.equal(guessReceiptCategory("Bawang merah"), "belanja_modal");
  const groups = splitReceipt([
    { name: "Beras", qty: 1, price: 10, category: "belanja_modal" },
    { name: "Gas", qty: 1, price: 20, category: "operasional" },
  ]);
  assert.deepEqual(groups, [
    { type: "belanja_modal", items: [{ name: "Beras", qty: 1, price: 10 }] },
    { type: "operasional", items: [{ name: "Gas", qty: 1, price: 20 }] },
  ]);
});

test("receipt reconciliation keeps the written total, folds discounts and flags gaps", async () => {
  const { reconcileReceipt, splitReceipt, ADJUSTMENT_NAME } = await import("../src/lib/receipt");
  // Tax line present: items sum to the written total exactly.
  const taxed = reconcileReceipt([
    { name: "Black Sakura", qty: 1, lineTotal: 45455, category: "belanja_modal" },
    { name: "PB1 (10%)", qty: 1, lineTotal: 4545, category: "operasional" },
  ], 50000);
  assert.equal(taxed.total, 50000);
  assert.equal(taxed.items.reduce((t, i) => t + i.qty * i.price, 0), 50000);
  // Discount folds into the line above; non-integer unit prices collapse to one line.
  const disc = reconcileReceipt([
    { name: "Hot Tuna", qty: 1, lineTotal: 67000, category: "belanja_modal" },
    { name: "Disc", qty: 1, lineTotal: -67000, category: "belanja_modal" },
    { name: "Tahu", qty: 3, unit: "pcs", lineTotal: 10000, category: "belanja_modal", uncertain: true },
  ], 10000);
  assert.deepEqual(disc.items.map((i) => [i.name, i.qty, i.price, i.uncertain ?? false]), [["Hot Tuna", 1, 0, false], ["Tahu (3 pcs)", 1, 10000, true]]);
  // Missing amount becomes a flagged operasional adjustment so saved totals match the receipt.
  const gap = reconcileReceipt([{ name: "Beras", qty: 1, lineTotal: 90000, category: "belanja_modal" }], 91000);
  assert.deepEqual(gap.items[1], { name: ADJUSTMENT_NAME, qty: 1, price: 1000, category: "operasional", uncertain: true });
  assert.deepEqual(splitReceipt(gap.items)[1].items, [{ name: ADJUSTMENT_NAME, qty: 1, price: 1000 }]);
  // No written total: fall back to the item sum.
  assert.equal(reconcileReceipt([{ name: "Gula", qty: 2, lineTotal: 30000, category: "belanja_modal" }], 0).total, 30000);
});

test("PUT v1/menu persists custom menus, supports archive filter, and enables Kasir checkout", async () => {
  const original = await (await call("GET", "v1/menu?includeArchived=1")).json();
  try {
    const updated = [
      ...original,
      { id: "bakso-urat", name: "Bakso Urat", price: 18000, category: "lauk", aliases: ["bakso urat"], active: true },
      { id: "menu-arsip", name: "Menu Arsip", price: 9000, category: "tambahan", aliases: ["arsip"], active: false, archivedAt: "2026-12-05T00:00:00Z" },
    ];
    const savedMenu = await call("PUT", "v1/menu", { items: updated });
    assert.equal(savedMenu.status, 200);
    const activeOnly = await (await call("GET", "v1/menu")).json();
    assert(activeOnly.some((m: { id: string }) => m.id === "bakso-urat"));
    assert(!activeOnly.some((m: { id: string }) => m.id === "menu-arsip"));
    const withArchived = await (await call("GET", "v1/menu?includeArchived=1")).json();
    assert(withArchived.some((m: { id: string }) => m.id === "menu-arsip"));

    const checkout = await call("POST", "v1/transactions", {
      type: "sale", at: "2026-12-05T12:00:00+07:00", source: "kasir", paymentMethod: "qris",
      items: [{ menuId: "bakso-urat", name: "Bakso Urat", qty: 2, price: 18000 }],
    });
    assert.equal(checkout.status, 201);
    const tx = await checkout.json();
    assert.equal(tx.total, 36000);
    await call("DELETE", `v1/transactions/${tx.id}`);
  } finally {
    await call("PUT", "v1/menu", { items: original });
  }
});

test("summarizeOwnerBatch forgives markdown JSON fences, fractional qty, and unknown items without failing the whole batch", async () => {
  process.env.LLM_URL = await provider((_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      choices: [{
        message: {
          content: "```json\n{\"summary\":\"\",\"kind\":\"sale\",\"items\":[{\"menuId\":\"nasi\",\"qty\":0.5},{\"menuId\":\"es_teh\",\"qty\":1},{\"menuId\":\"es-teh\",\"qty\":1},{\"menuId\":\"menu-asing\",\"name\":\"Soto Babat\",\"qty\":1}],\"unmatched\":[]}\n```",
        },
        finish_reason: "stop",
      }],
    }));
  });
  process.env.LLM_MODEL = "test";
  const catalog = [
    { id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi"], active: true },
    { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh"], active: true },
  ];
  const res = await call("POST", "v1/owner/batches/summarize", { batchId: "b-forgive", text: "nasi setengah es teh dua soto babat", catalog });
  assert.equal(res.status, 200, await res.clone().text());
  const data = await res.json();
  assert.deepEqual(data.items.map((i: { menuId: string; qty: number }) => [i.menuId, i.qty]), [["nasi", 0.5], ["es-teh", 2]]);
  assert.equal(data.total, 10500);
  assert.deepEqual(data.unmatched, ["Soto Babat"]);
  assert(data.summary.length > 0);
});

test("summarizeOwnerBatch drops non-food chatter from unmatched while keeping unknown food items", async () => {
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "Nasi 2, rendang 1",
    kind: "sale",
    items: [{ menuId: "nasi", qty: 2 }],
    unmatched: ["permisi", "sorry", "maaf ya", "coklat"],
  }));
  process.env.LLM_MODEL = "test";
  const catalog = [{ id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi"], active: true }];
  const res = await call("POST", "v1/owner/batches/summarize", { batchId: "b-chatter", text: "permisi sorry nasi 2 coklat 1", catalog });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.unmatched, ["coklat"]);

  // Pure chatter only -> unmatched becomes empty so Owner auto-confirms cleanly.
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "Nasi 2",
    kind: "sale",
    items: [{ menuId: "nasi", qty: 2 }],
    unmatched: ["permisi", "sorry"],
  }));
  const cleanRes = await call("POST", "v1/owner/batches/summarize", { batchId: "b-clean", text: "permisi sorry nasi 2", catalog });
  assert.equal(cleanRes.status, 200);
  assert.deepEqual((await cleanRes.json()).unmatched, []);

  // Pure ambient non-transaction chatter -> empty items & unmatched, total 0 (ignored quietly by Owner UI).
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "Bukan transaksi",
    kind: "sale",
    items: [],
    unmatched: [],
  }));
  const chatRes = await call("POST", "v1/owner/batches/summarize", { batchId: "b-ambient", text: "panas banget ya bu hari ini", catalog });
  assert.equal(chatRes.status, 200);
  const chatData = await chatRes.json();
  assert.deepEqual(chatData.items, []);
  assert.deepEqual(chatData.unmatched, []);
  assert.equal(chatData.total, 0);
});

test("summarizeOwnerBatch extracts paymentMethod, splits multi-customer rush batches, and dedupes recent handover repeats", async () => {
  const catalog = [
    { id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi"], active: true },
    { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh"], active: true },
  ];

  // 1. Multi-transaction rush batch with distinct payment methods
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "2 transaksi",
    kind: "sale",
    items: [],
    unmatched: [],
    transactions: [
      { summary: "Pembeli 1: 2 Nasi", kind: "sale", paymentMethod: "qris", items: [{ menuId: "nasi", qty: 2 }], unmatched: [] },
      { summary: "Pembeli 2: 1 Es Teh", kind: "sale", paymentMethod: "tunai", items: [{ menuId: "es-teh", qty: 1 }], unmatched: [] },
    ],
  }));
  process.env.LLM_MODEL = "test";
  const multiRes = await call("POST", "v1/owner/batches/summarize", { batchId: "b-multi", text: "nasi 2 qris, terus es teh 1 tunai", catalog });
  assert.equal(multiRes.status, 200);
  const multiData = await multiRes.json();
  assert.equal(multiData.transactions.length, 2);
  assert.equal(multiData.transactions[0].paymentMethod, "qris");
  assert.equal(multiData.transactions[0].total, 10000);
  assert.equal(multiData.transactions[1].paymentMethod, "tunai");
  assert.equal(multiData.transactions[1].total, 4000);

  // 2. Cross-batch handover/payment repeat of a recent transaction -> returns duplicateOfId + paymentMethod without double-counting
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "Pembayaran QRIS untuk transaksi sebelumnya",
    kind: "sale",
    paymentMethod: "qris",
    duplicateOfId: "tx-recent-1",
    items: [],
    unmatched: [],
  }));
  const dupRes = await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-dup",
    text: "nih mas nasi 2 ya, bayar QRIS",
    catalog,
    recentTransactions: [{ id: "tx-recent-1", secondsAgo: 25, summary: "Nasi Putih ×2" }],
  });
  assert.equal(dupRes.status, 200);
  const dupData = await dupRes.json();
  assert.equal(dupData.duplicateOfId, "tx-recent-1");
  assert.equal(dupData.paymentMethod, "qris");
  assert.deepEqual(dupData.items, []);

  // 3. Safety net rescues clear orders if the LLM falsely returns "Bukan transaksi",
  // while still ignoring pure cancellations or non-order chatter.
  process.env.LLM_URL = await provider((_req, res) => completion(res, {
    summary: "Bukan transaksi",
    kind: "sale",
    paymentMethod: "",
    duplicateOfId: "",
    items: [],
    unmatched: [],
  }));
  const catalogWithRendang = [
    ...catalog,
    { id: "rendang", name: "Rendang", price: 18000, category: "lauk", aliases: ["rendang"], active: true },
  ];

  const rescued1 = await (await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-rescue-1",
    text: "Oke, Nasi Ayam 2 ya.",
    catalog: catalogWithRendang,
  })).json();
  assert.deepEqual(rescued1.items.map((i: { menuId: string; qty: number }) => [i.menuId, i.qty]), [["nasi", 1]]);
  assert.deepEqual(rescued1.unmatched, ["ayam"]);

  const rescued2 = await (await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-rescue-2",
    text: "mau beli nasi putih sama rendang minumnya s-t",
    catalog: catalogWithRendang,
  })).json();
  assert.deepEqual(rescued2.items.map((i: { menuId: string; qty: number }) => [i.menuId, i.qty]), [["nasi", 1], ["rendang", 1]]);

  const ignoredCancel = await (await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-ignore-cancel",
    text: "nggak jadi nasi rendang, batal",
    catalog: catalogWithRendang,
  })).json();
  assert.deepEqual(ignoredCancel.items, []);

  const ignoredChatter = await (await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-ignore-chatter",
    text: "rendang di sini enak ya",
    catalog: catalogWithRendang,
  })).json();
  assert.deepEqual(ignoredChatter.items, []);

  const ignoredReview = await (await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-ignore-review",
    text: "Enak banget sih sumpah nasi padang juga. Lu pakai nasi, ada rendang,",
    catalog: catalogWithRendang,
  })).json();
  assert.deepEqual(ignoredReview.items, []);
  assert.deepEqual(ignoredReview.unmatched, []);
});

test("server redacts PII before LLM calls, in receipt text output, and in saved transcripts", async () => {
  const seenPayloads: string[] = [];
  process.env.LLM_MODEL = "demo";
  process.env.LLM_VISION = "true";
  process.env.LLM_URL = await provider((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      seenPayloads.push(rawBody);
      if (rawBody.includes("Baca struk belanja ini.")) {
        return completion(res, {
          merchant: "Toko Maju 0812-3456-7890 NPWP 01.336.238.9-054.000",
          date: "2026-12-06",
          items: [
            { name: "Pulsa 081234567890", qty: 1, lineTotal: 52000, category: "operasional" },
            { name: "Beras 5kg", qty: 1, lineTotal: 75000, category: "belanja_modal" },
          ],
          total: 127000,
        });
      }
      return completion(res, {
        summary: "Nasi Putih ×2",
        kind: "sale",
        paymentMethod: "qris",
        duplicateOfId: "",
        items: [{ menuId: "nasi", qty: 2 }],
        unmatched: [],
      });
    });
  });

  // 1. parseOrder scrubs transcript before sending to LLM.
  const orderRes = await call("POST", "v1/orders/parse", {
    context: "kasir",
    text: "nasi putih 2, kirim ke 081234567890 email tes@toko.id",
  });
  assert.equal(orderRes.status, 200);
  assert.ok(!seenPayloads[0].includes("081234567890"));
  assert.ok(!seenPayloads[0].includes("tes@toko.id"));
  assert.ok(seenPayloads[0].includes("[TELEPON]"));
  assert.ok(seenPayloads[0].includes("[EMAIL]"));

  // 2. summarizeOwnerBatch scrubs batch text and recentTransactions summary before LLM.
  const catalog = [{ id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi"], active: true }];
  const batchRes = await call("POST", "v1/owner/batches/summarize", {
    batchId: "b-pii",
    text: "nasi 2 transfer rekening BCA 1234 5678 90",
    catalog,
    recentTransactions: [{ id: "tx-1", secondsAgo: 10, summary: "WA 0813-9876-5432 nasi 2" }],
  });
  assert.equal(batchRes.status, 200);
  assert.ok(!seenPayloads[1].includes("1234 5678 90"));
  assert.ok(!seenPayloads[1].includes("0813-9876-5432"));
  assert.ok(seenPayloads[1].includes("[NOMOR]"));
  assert.ok(seenPayloads[1].includes("[TELEPON]"));

  // 3. parseReceipt scrubs PII from extracted merchant and item names.
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const form = new FormData();
  form.append("image", new Blob([pngHeader], { type: "image/png" }), "nota.png");
  const receiptRes = await POST(
    new Request("http://localhost/api/v1/receipts/parse", { method: "POST", body: form }),
    { params: Promise.resolve({ path: ["v1", "receipts", "parse"] }) },
  );
  assert.equal(receiptRes.status, 200);
  const receipt = await receiptRes.json();
  assert.equal(receipt.merchant, "Toko Maju [TELEPON] NPWP [NPWP]");
  assert.equal(receipt.items[0].name, "Pulsa [TELEPON]");
  assert.equal(receipt.items[1].name, "Beras 5kg");

  // 4. Saving a transaction scrubs transcript but preserves intentional manual note.
  const savedRes = await call("POST", "v1/transactions", {
    ...sale,
    transcript: "nasi 2 nomor hp 0812-3456-7890",
    note: "bon Pak Budi 0812-3456-7890",
  });
  assert.equal(savedRes.status, 201);
  const saved = await savedRes.json();
  assert.equal(saved.transcript, "nasi 2 nomor hp [TELEPON]");
  assert.equal(saved.note, "bon Pak Budi 0812-3456-7890");
  await call("DELETE", `v1/transactions/${saved.id}`);
});

test("voice batches roll back on second insert and retry safely across changed parses and manual selection", async () => {
  const db = await database();
  const catalog = await (await call("GET", "v1/menu")).json();
  const entry = { type: "sale", items: [{ menuId: "nasi", qty: 1 }], reviewStatus: "confirmed" };
  const batch = { batchId: "voice-atomic", transcript: "nasi satu lalu nasi dua", at: sale.at, catalog,
    entries: [entry, { ...entry, items: [{ menuId: "nasi", qty: 2 }] }] };
  const endpoint = "v1/owner/batches";
  const count = async () => Number((await db.execute("SELECT count(*) AS n FROM transactions WHERE batch_id LIKE 'voice-atomic%'")).rows[0].n);
  await db.execute("CREATE TRIGGER fail_voice_second BEFORE INSERT ON transactions WHEN NEW.batch_id = 'voice-atomic-2' BEGIN SELECT RAISE(ABORT, 'test second insert'); END");
  try {
    assert.equal((await call("POST", endpoint, batch)).status, 500);
    assert.equal(await count(), 0);
  } finally {
    await db.execute("DROP TRIGGER fail_voice_second");
  }
  const results = await Promise.all([call("POST", endpoint, batch), call("POST", endpoint, batch)]);
  assert.deepEqual(results.map(r => r.status), [201, 201]);
  const [a, b] = await Promise.all(results.map(r => r.json()));
  assert.notEqual(a.replayed, b.replayed);
  assert.deepEqual(a.transactions.map((t: Transaction) => t.id), b.transactions.map((t: Transaction) => t.id));
  assert.deepEqual(a.transactions.map((t: Transaction) => t.total), [5000, 10000]);
  for (const reviewStatus of ["confirmed", "pending"]) {
    const replay = await (await call("POST", endpoint, { ...batch, entries: [{ ...entry, reviewStatus }] })).json();
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.transactions.map((t: Transaction) => t.id), a.transactions.map((t: Transaction) => t.id));
  }
  assert.equal(await count(), 2);
  const legacy = await (await call("POST", "v1/transactions", { ...sale, batchId: "voice-legacy-1" })).json();
  const old = await (await call("POST", endpoint, { ...batch, batchId: "voice-legacy" })).json();
  assert.equal(old.replayed, true);
  assert.deepEqual(old.transactions.map((t: Transaction) => t.id), [legacy.id]);
  for (const t of [...a.transactions, legacy]) await call("DELETE", "v1/transactions/" + t.id);
});
