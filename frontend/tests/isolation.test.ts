import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { GET as transcribeGet, POST as transcribePost } from "../src/app/api/v1/transcribe/route";
import { voiceEvents } from "../src/lib/server/voice-events";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-isolation-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/test.db`,
  GOOGLE_CLIENT_ID: "isolation-client",
  GOOGLE_CLIENT_SECRET: "isolation-secret",
  ALLOWED_LOGIN_EMAILS: "akun-a@test.local, akun-b@test.local",
});
delete process.env.AUTH_ALLOWED_EMAILS;
delete process.env.AUTH_COOKIE_DOMAIN;

const tokenA = "a".repeat(48);
const tokenB = "b".repeat(48);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const cookieA = `petung_session=${tokenA}`;
const cookieB = `petung_session=${tokenB}`;
const servers: Server[] = [];

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
async function call(who: "A" | "B" | "anon", method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (who !== "anon") headers.cookie = who === "A" ? cookieA : cookieB;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const request = new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](request, {
    params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }),
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

async function voice(who: "A" | "B", method: Method, payload?: unknown, key = "c".repeat(64)) {
  const headers: Record<string, string> = {
    cookie: who === "A" ? cookieA : cookieB,
    "x-voice-key": key,
    origin: "http://localhost",
  };
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  const res = await voiceEvents(new Request("http://localhost/api/v1/voice-events", {
    method, headers, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }));
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

async function provider(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

let storeA = "";
let storeB = "";

before(async () => {
  const db = await ensureAuthTables();
  const now = new Date().toISOString();
  await db.batch([
    { sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,?,?,?)", args: ["google:akun-a", "akun-a@test.local", "Akun A", "", now, now] },
    { sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,?,?,?)", args: ["google:akun-b", "akun-b@test.local", "Akun B", "", now, now] },
    { sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [sha(tokenA), "google:akun-a", Date.now() + 86400_000, now] },
    { sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [sha(tokenB), "google:akun-b", Date.now() + 86400_000, now] },
  ], "write");
});

after(async () => {
  (await database()).close();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("every data endpoint rejects requests without a session", async () => {
  const endpoints: [Method, string, unknown?][] = [
    ["GET", "v1/menu"],
    ["PUT", "v1/menu", { items: [] }],
    ["GET", "v1/settings/profile"],
    ["PUT", "v1/settings/profile", { name: "X", openingTime: "07:00", closingTime: "21:00" }],
    ["GET", "v1/stores"],
    ["POST", "v1/stores", { name: "X", city: "", openingTime: "07:00", closingTime: "21:00" }],
    ["PATCH", "v1/stores/whatever", { name: "X", city: "", openingTime: "07:00", closingTime: "21:00" }],
    ["POST", "v1/orders/parse", { text: "nasi", context: "kasir" }],
    ["POST", "v1/owner/batches", { batchId: "b", at: "2026-12-27T10:00:00+07:00", transcript: "", catalog: [], entries: [] }],
    ["POST", "v1/owner/batches/summarize", { batchId: "b", text: "nasi", catalog: [] }],
    ["POST", "v1/receipts/parse", {}],
    ["GET", "v1/transactions"],
    ["POST", "v1/transactions", {}],
    ["PATCH", "v1/transactions/0123456789abcdef0123456789abcdef", { note: "x" }],
    ["DELETE", "v1/transactions/0123456789abcdef0123456789abcdef"],
    ["GET", "v1/summary"],
  ];
  for (const [method, endpoint, body] of endpoints) {
    assert.equal((await call("anon", method, endpoint, body)).status, 401, `${method} ${endpoint}`);
  }
  const voiceAnon = await voiceEvents(new Request("http://localhost/api/v1/voice-events", { headers: { "x-voice-key": "c".repeat(64) } }));
  assert.equal(voiceAnon.status, 401);
  assert.equal((await transcribeGet(new Request("http://localhost/api/v1/transcribe"))).status, 401);
  assert.equal((await transcribePost(new Request("http://localhost/api/v1/transcribe", { method: "POST" }))).status, 401);
  assert.equal((await call("A", "GET", "v1/transactions")).status, 200);
});

test("accounts get separate stores and cannot list or modify each other's store", async () => {
  const listA = await call("A", "GET", "v1/stores");
  const listB = await call("B", "GET", "v1/stores");
  assert.equal(listA.status, 200);
  assert.equal(listB.status, 200);
  const storesA = listA.data as { id: string; name: string }[];
  const storesB = listB.data as { id: string; name: string }[];
  assert.equal(storesA.length, 1);
  assert.equal(storesB.length, 1);
  storeA = storesA[0].id;
  storeB = storesB[0].id;
  assert.notEqual(storeA, storeB);

  assert.equal((await call("A", "PATCH", `v1/stores/${storeA}`, { name: "Toko A", city: "Solo", openingTime: "07:00", closingTime: "21:00" })).status, 200);
  assert.equal((await call("B", "PATCH", `v1/stores/${storeB}`, { name: "Toko B", city: "Malang", openingTime: "08:00", closingTime: "20:00" })).status, 200);
  const cross = await call("B", "PATCH", `v1/stores/${storeA}`, { name: "Diretas B", city: "", openingTime: "07:00", closingTime: "21:00" });
  assert.equal(cross.status, 404);
  const shopsA = await call("A", "GET", "v1/stores");
  assert.equal((shopsA.data as { id: string; name: string }[]).find((s) => s.id === storeA)?.name, "Toko A");
  // One account has only one store: creating a second one is rejected, not shared.
  assert.equal((await call("B", "POST", "v1/stores", { name: "Toko Kedua B", city: "", openingTime: "07:00", closingTime: "21:00" })).status, 409);
});

test("menu and store profile are isolated and ignore client storeId", async () => {
  const menuA = [{ id: "rahasia-a", name: "Menu Rahasia A", price: 12345, category: "nasi", aliases: ["rahasia"], active: true }];
  const menuB = [{ id: "menu-b", name: "Menu B", price: 5000, category: "minuman", aliases: ["b"], active: true }];
  assert.equal((await call("A", "PUT", "v1/menu", { items: menuA })).status, 200);
  assert.equal((await call("B", "PUT", "v1/menu", { items: menuB })).status, 200);
  const readA = (await call("A", "GET", "v1/menu")).data as { id: string }[];
  const readB = (await call("B", "GET", "v1/menu")).data as { id: string }[];
  assert.deepEqual(readA.map((x) => x.id), ["rahasia-a"]);
  assert.deepEqual(readB.map((x) => x.id), ["menu-b"]);
  assert.equal((await call("B", "GET", `v1/menu?storeId=${storeA}&includeArchived=1`)).status, 200);
  assert.deepEqual(((await call("B", "GET", "v1/menu?includeArchived=1")).data as { id: string }[]).map((x) => x.id), ["menu-b"]);

  const profileA = { name: "Warung Rahasia A", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "0811", onboardingComplete: true };
  const profileB = { name: "Warung B", openingTime: "08:00", closingTime: "20:00", whatsappNumber: "", onboardingComplete: true };
  assert.equal((await call("A", "GET", "v1/settings/profile")).data, null);
  assert.equal((await call("A", "PUT", "v1/settings/profile", profileA)).status, 200);
  assert.equal((await call("B", "GET", "v1/settings/profile")).data, null);
  assert.equal((await call("B", "PUT", "v1/settings/profile", profileB)).status, 200);
  assert.equal(((await call("A", "GET", "v1/settings/profile")).data as { name: string }).name, "Warung Rahasia A");
  assert.equal(((await call("B", "GET", "v1/settings/profile")).data as { name: string }).name, "Warung B");
});

test("transactions, summary, patch and delete only touch the session's own store", async () => {
  const createdA = await call("A", "POST", "v1/transactions", {
    type: "sale", at: "2026-12-27T10:00:00+07:00", source: "manual", paymentMethod: "tunai",
    items: [{ menuId: "rahasia-a", name: "x", qty: 2, price: 1 }],
  });
  assert.equal(createdA.status, 201);
  const txA = createdA.data as { id: string; total: number };
  assert.equal(txA.total, 24690);

  const createdB = await call("B", "POST", "v1/transactions", {
    type: "sale", at: "2026-12-27T11:00:00+07:00", source: "manual",
    items: [{ menuId: "menu-b", name: "y", qty: 1, price: 1 }],
  });
  assert.equal(createdB.status, 201);
  const txB = createdB.data as { id: string; total: number };
  assert.equal(txB.total, 5000);

  const listA = (await call("A", "GET", "v1/transactions")).data as { id: string }[];
  const listB = (await call("B", "GET", "v1/transactions")).data as { id: string }[];
  assert.deepEqual(listA.map((x) => x.id), [txA.id]);
  assert.deepEqual(listB.map((x) => x.id), [txB.id]);
  // Passing another store's id in query input is ignored.
  const spoofed = (await call("B", "GET", `v1/transactions?storeId=${storeA}`)).data as { id: string }[];
  assert.deepEqual(spoofed.map((x) => x.id), [txB.id]);

  assert.equal((await call("B", "PATCH", `v1/transactions/${txA.id}`, { note: "diubah B" })).status, 404);
  assert.equal((await call("B", "DELETE", `v1/transactions/${txA.id}`)).status, 404);
  const stillA = (await call("A", "GET", "v1/transactions")).data as { id: string; note?: string }[];
  assert.equal(stillA[0].id, txA.id);
  assert.equal(stillA[0].note, undefined);

  const summaryA = (await call("A", "GET", "v1/summary?range=daily")).data as { totals: { revenue: number } };
  const summaryB = (await call("B", "GET", "v1/summary?range=daily")).data as { totals: { revenue: number } };
  assert.equal(summaryA.totals.revenue, 24690);
  assert.equal(summaryB.totals.revenue, 5000);
  // Own write still works.
  assert.equal((await call("A", "PATCH", `v1/transactions/${txA.id}`, { note: "punya A" })).status, 200);
  assert.equal((await call("A", "DELETE", `v1/transactions/${txA.id}`)).status, 204);
  assert.deepEqual((await call("A", "GET", "v1/transactions")).data, []);
  assert.equal(((await call("B", "GET", "v1/transactions")).data as { id: string }[]).length, 1);
  assert.equal((await call("B", "DELETE", `v1/transactions/${txB.id}`)).status, 204);
});

test("voice batches use each store's own menu and the same batchId cannot leak across accounts", async () => {
  const batchBody = (menuId: string, at: string) => ({
    batchId: "same-batch-id",
    at,
    transcript: "satu",
    catalog: [{ id: menuId, name: menuId === "rahasia-a" ? "Menu Rahasia A" : "Menu B", price: menuId === "rahasia-a" ? 12345 : 5000, category: "nasi", aliases: [], active: true }],
    entries: [{ type: "sale", items: [{ menuId, qty: 1 }], reviewStatus: "confirmed" }],
  });
  const saveA = await call("A", "POST", "v1/owner/batches", batchBody("rahasia-a", "2026-12-27T12:00:00+07:00"));
  const saveB = await call("B", "POST", "v1/owner/batches", batchBody("menu-b", "2026-12-27T12:00:00+07:00"));
  assert.equal(saveA.status, 201);
  assert.equal(saveB.status, 201);
  const txA = (saveA.data as { transactions: { id: string; total: number }[] }).transactions[0];
  const txB = (saveB.data as { transactions: { id: string; total: number }[] }).transactions[0];
  assert.notEqual(txA.id, txB.id);
  assert.equal(txA.total, 12345);
  assert.equal(txB.total, 5000);
  assert.deepEqual(((await call("A", "GET", "v1/transactions")).data as { id: string }[]).map((x) => x.id), [txA.id]);
  assert.deepEqual(((await call("B", "GET", "v1/transactions")).data as { id: string }[]).map((x) => x.id), [txB.id]);
  // Retry within the same account is idempotent and only returns its own row.
  const retryA = await call("A", "POST", "v1/owner/batches", batchBody("rahasia-a", "2026-12-27T12:00:00+07:00"));
  assert.equal(retryA.status, 201);
  const retryData = retryA.data as { replayed: boolean; transactions: { id: string }[] };
  assert.equal(retryData.replayed, true);
  assert.deepEqual(retryData.transactions.map((x) => x.id), [txA.id]);
});

test("order parsing builds LLM context only from the caller's menu", async () => {
  let captured = "";
  process.env.LLM_URL = await provider((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      captured = body;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ kind: "sale", items: [], unmatched: [] }) }, finish_reason: "stop" }] }));
    });
  });
  process.env.LLM_MODEL = "isolation-test-model";
  try {
    const parseB = await call("B", "POST", "v1/orders/parse", { text: "menu", context: "kasir" });
    assert.equal(parseB.status, 200);
    assert.ok(!captured.includes("Menu Rahasia A"), "B's parser must not see A's menu");
    assert.ok(captured.includes("Menu B"));
    const parseA = await call("A", "POST", "v1/orders/parse", { text: "menu", context: "kasir" });
    assert.equal(parseA.status, 200);
    assert.ok(captured.includes("Menu Rahasia A"));
    assert.ok(!captured.includes("Menu B"));
  } finally {
    delete process.env.LLM_URL;
    delete process.env.LLM_MODEL;
  }
});

test("voice history is isolated per account even with the same browser key", async () => {
  const event = { id: "event-same-1", stage: "stt", status: "filtered", raw: "rahasia A", reason: "filter" };
  assert.equal((await voice("A", "POST", event)).status, 200);
  assert.equal(((await voice("B", "GET")).data as { events: unknown[] }).events.length, 0);
  assert.equal((await voice("B", "PATCH", { id: event.id, correction: "diubah B" })).status, 404);
  assert.equal((await voice("B", "DELETE")).status, 200);
  const stillA = (await voice("A", "GET")).data as { events: { id: string; raw: string }[] };
  assert.equal(stillA.events.length, 1);
  assert.equal(stillA.events[0].raw, "rahasia A");
  // B can store its own row with the same clip id without overwriting A's row.
  assert.equal((await voice("B", "POST", { ...event, raw: "rahasia B" })).status, 200);
  const listB = (await voice("B", "GET")).data as { events: { raw: string }[] };
  assert.equal(listB.events.length, 1);
  assert.equal(listB.events[0].raw, "rahasia B");
  assert.equal(((await voice("A", "GET")).data as { events: { raw: string }[] }).events[0].raw, "rahasia A");
});

test("legacy rows without an owner stay invisible to every account and new writes record store_id/user_id", async () => {
  const db = await database();
  await db.execute(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL CHECK(json_valid(value) AND json_type(value) = 'object'),
    updated_at TEXT NOT NULL
  )`);
  await db.batch([
    { sql: `INSERT INTO transactions (id,type,at,at_utc,items,total,source,note,transcript,payment_method,created_at)
            VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','sale','2026-12-01T00:00:00+07:00','2026-12-01T00:00:00.000000000Z','[{"name":"lama","qty":1,"price":9999}]',9999,'manual','legacy-row','','','2026-12-01T00:00:00Z')`, args: [] },
    { sql: "INSERT INTO menu_items (id,name,price,category,aliases,position) VALUES ('legacy-menu','Menu Lama',1000,'nasi','[]',99)", args: [] },
    { sql: "INSERT INTO settings (key,value,updated_at) VALUES ('store_profile','{\"name\":\"Warung Lama\",\"openingTime\":\"07:00\",\"closingTime\":\"21:00\",\"whatsappNumber\":\"\",\"onboardingComplete\":true}','2026-12-01T00:00:00Z') ON CONFLICT(key) DO NOTHING", args: [] },
  ], "write");
  const rowsA = (await call("A", "GET", "v1/transactions")).data as { note?: string }[];
  const rowsB = (await call("B", "GET", "v1/transactions")).data as { note?: string }[];
  assert.ok(!rowsA.some((row) => row.note === "legacy-row"));
  assert.ok(!rowsB.some((row) => row.note === "legacy-row"));
  assert.ok(!((await call("A", "GET", "v1/menu")).data as { id: string }[]).some((x) => x.id === "legacy-menu"));
  assert.notEqual(((await call("A", "GET", "v1/settings/profile")).data as { name: string }).name, "Warung Lama");
  assert.notEqual(((await call("B", "GET", "v1/settings/profile")).data as { name: string }).name, "Warung Lama");

  const created = await call("A", "POST", "v1/transactions", {
    type: "operasional", at: "2026-12-27T13:00:00+07:00", source: "manual",
    items: [{ name: "Gas", qty: 1, price: 20000 }],
  });
  assert.equal(created.status, 201);
  const id = (created.data as { id: string }).id;
  const row = await db.execute({ sql: "SELECT store_id,user_id FROM transactions WHERE id=?", args: [id] });
  assert.equal(row.rows[0].store_id, storeA);
  assert.equal(row.rows[0].user_id, "google:akun-a");
  const menuRow = await db.execute({ sql: "SELECT store_id,user_id FROM store_menu_items WHERE store_id=? AND id='rahasia-a'", args: [storeA] });
  assert.equal(menuRow.rows[0].user_id, "google:akun-a");
  const profileRow = await db.execute({ sql: "SELECT user_id FROM store_profiles WHERE store_id=?", args: [storeA] });
  assert.equal(profileRow.rows[0].user_id, "google:akun-a");
});
