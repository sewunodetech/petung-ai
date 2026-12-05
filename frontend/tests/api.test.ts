import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { readFile, rm } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { GET, POST, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { getMenu } from "../src/lib/server/menu";
import { database } from "../src/lib/server/db";
import { summarize } from "../src/lib/server/store";
import { timeKey } from "../src/lib/server/validation";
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
  await rm(folder, { recursive: true, force: true });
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
async function call(method: "GET" | "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) {
  const req = new Request(`http://localhost/api/${endpoint}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
  return { GET, POST, PATCH, DELETE }[method](req, { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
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
  const summary = await summarize("daily", new Date("2026-12-06T05:00:00Z"));
  assert.equal(summary.buckets[5].revenue, 10000);
  assert.equal(summary.buckets[6].start, "2026-12-06T00:00:00+07:00");
  assert.equal(summary.buckets[6].operasional, 10000);
  assert.equal(summary.totals.staffMeals, 10000);
  assert.equal(summary.totals.profit, -10000);
  assert.equal(summary.totals.saleCount, 1);
  const weekly = await summarize("weekly", new Date("2026-12-06T05:00:00Z"));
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

test("receipt extraction uses vision provider and recomputes unit-price totals", async () => {
  let textCalls = 0;
  process.env.LLM_URL = await provider((_req, res) => { textCalls++; res.end(); });
  process.env.LLM_MODEL = "text";
  process.env.LLM_FALLBACK_URL = await provider((_req, res) => completion(res, {
    merchant: "Toko", date: "2026-12-05", items: [{ name: "Beras", qty: 3, unit: "kg", price: 15000 }], total: 1,
  }));
  process.env.LLM_FALLBACK_MODEL = "vision";
  process.env.LLM_FALLBACK_VISION = "true";
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array([255, 216, 255, 0])], { type: "image/jpeg" }), "receipt.jpg");
  const req = new Request("http://localhost/api/v1/receipts/parse", { method: "POST", body: form });
  const res = await POST(req, { params: Promise.resolve({ path: ["v1", "receipts", "parse"] }) });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).total, 45000);
  assert.equal(textCalls, 0);
});

test("browser API sends audio directly to configured transcription server", async () => {
  const audio = new Blob(["recorded audio"], { type: "audio/webm" });
  await assert.rejects(liveApi.transcribe(audio), /belum dikonfigurasi/);
  let received = "";
  process.env.NEXT_PUBLIC_TRANSCRIBE_URL = await provider(async (req, res) => {
    for await (const chunk of req) received += chunk.toString();
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ text: "nasi dua", language: "id-ID" }));
  });
  assert.equal((await liveApi.transcribe(audio)).text, "nasi dua");
  assert(received.includes('name="audio"'));
  assert(received.includes("recorded audio"));
});


test("database menu drives LLM context, cached parsing, and fresh checkout prices", async () => {
  const db = await database();
  await db.execute({
    sql: "INSERT INTO menu_items (id,name,price,category,aliases,position) VALUES (?,?,?,?,?,?)",
    args: ["soto-test", "Soto Ayam", 7000, "lauk", JSON.stringify(["soto", "soto ayam"]), 100],
  });
  try {
    const loading = getMenu({ fresh: true });
    assert.equal(loading, getMenu({ fresh: true }), "concurrent loads must share one query");
    await loading;
    const menu = await (await call("GET", "v1/menu")).json();
    assert.equal(menu.find((item: { id: string }) => item.id === "soto-test").price, 7000);
    await db.execute("UPDATE menu_items SET price=7500 WHERE id='soto-test'");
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
    await db.execute("DELETE FROM menu_items WHERE id='soto-test'");
    const patched = await call("PATCH", `v1/transactions/${saved.id}`, { note: "Harga historis" });
    assert.equal(patched.status, 200);
    assert.equal((await patched.json()).total, 15000, "metadata edits must preserve historical items after menu deletion");
    await call("DELETE", `v1/transactions/${saved.id}`);
  } finally {
    await db.execute("DELETE FROM menu_items WHERE id='soto-test'");
    await getMenu({ fresh: true });
  }
});

test("menu cache expires after 30 seconds and recovers from a failed refresh", async () => {
  const db = await database();
  const original = await getMenu({ fresh: true });
  const now = Date.now;
  try {
    await db.execute("UPDATE menu_items SET price=6500 WHERE id='nasi'");
    assert.equal(await getMenu(), original);
    Date.now = () => now() + 30001;
    const refreshed = await getMenu();
    assert.equal(refreshed.find((item) => item.id === "nasi")?.price, 6500);
    Date.now = now;
    await db.execute("ALTER TABLE menu_items RENAME TO menu_temporarily_unavailable");
    await assert.rejects(getMenu({ fresh: true }));
    await db.execute("ALTER TABLE menu_temporarily_unavailable RENAME TO menu_items");
    assert.equal((await getMenu({ fresh: true })).find((item) => item.id === "nasi")?.price, 6500);
  } finally {
    Date.now = now;
    await db.execute("UPDATE menu_items SET price=5000 WHERE id='nasi'");
    await getMenu({ fresh: true });
  }
});
