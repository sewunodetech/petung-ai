import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { GET as adminPaymentsGet } from "../src/app/api/admin/payments/route";
import { PATCH as adminConfigPatch } from "../src/app/api/admin/payments/config/route";
import { GET as adminQrisGet, POST as adminQrisPost } from "../src/app/api/admin/payments/qris/route";
import { POST as adminApprovePost } from "../src/app/api/admin/payments/[id]/approve/route";
import { POST as adminRejectPost } from "../src/app/api/admin/payments/[id]/reject/route";
import { GET as adminProofGet } from "../src/app/api/admin/payments/[id]/proof/route";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { createAdminUser, ADMIN_COOKIE, login } from "../src/lib/server/admin/auth";
import { growthDatabase } from "../src/lib/server/growth/db";
import { getPaymentSummaryReal } from "../src/lib/server/growth/payments";
import { storeIdForUser } from "../src/lib/server/ids";

const root = path.join(import.meta.dirname, "..");
const folder = mkdtempSync(path.join(tmpdir(), "sebut-payments-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/pay.db`,
  GOOGLE_CLIENT_ID: "pay-client",
  GOOGLE_CLIENT_SECRET: "pay-secret",
  LOGIN_ACCESS_MODE: "open",
  ALLOWED_LOGIN_EMAILS: "",
});
delete process.env.ACCESS_ENFORCEMENT_ENABLED;
delete process.env.AUTH_COOKIE_DOMAIN;
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_USERNAME;

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const fileOf = (bytes: Uint8Array, name: string, type: string) => new File([Uint8Array.from(bytes).buffer], name, { type });
const tokens = { A: "a".repeat(48), B: "b".repeat(48), C: "c".repeat(48), D: "d".repeat(48) };
const cookies = Object.fromEntries(Object.entries(tokens).map(([key, token]) => [key, `petung_session=${token}`])) as Record<"A" | "B" | "C" | "D", string>;
const qrisJpeg = readFileSync(path.join(root, "public/payments/qris-webkitin.jpg"));
const tinyHeic = readFileSync(path.join(root, "tests/fixtures/tiny.heic"));
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const EXIF_MARKER = "EXIF-PRIVATE-GPS-12345";
const DEFAULT_FEATURES = "Akses penuh semua fitur Sebut AI\nKasir suara & catat transaksi seharian\nFoto struk belanja & laporan laba harian\nRekap Tutup Hari ke WhatsApp";

let superCookie = "";
let analystCookie = "";

function dirtyJpeg(): Buffer {
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from(EXIF_MARKER, "latin1")]);
  const length = payload.length + 2;
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, length >> 8, length & 0xff]), payload]);
  return Buffer.concat([qrisJpeg.subarray(0, 2), segment, qrisJpeg.subarray(2)]);
}

function dirtyPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    return out;
  };
  const ihdrEnd = 8 + 12 + 13;
  return Buffer.concat([
    tinyPng.subarray(0, ihdrEnd),
    chunk("eXIf", Buffer.from("MM\0*GPS-PRIVATE", "latin1")),
    chunk("tEXt", Buffer.from("Comment\0private note", "latin1")),
    tinyPng.subarray(ihdrEnd),
  ]);
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

async function callCookie(cookie: string, method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, res };
}

async function callRaw(cookie: string, method: Method, endpoint: string) {
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers: cookie ? { cookie } : {},
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}

async function callForm(cookie: string, form: FormData) {
  const res = await POST(new Request("http://localhost/api/v1/payments", {
    method: "POST", headers: { cookie, origin: "http://localhost" }, body: form,
  }), { params: Promise.resolve({ path: ["v1", "payments"] }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, res };
}

async function callAdmin(
  route: (request: Request, context: any) => Promise<Response> | Response,
  cookie: string,
  url: string,
  init: RequestInit = {},
  id = "",
) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await route(new Request(`http://localhost${url}`, { ...init, headers }), { params: Promise.resolve({ id }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, res };
}

function proofForm(options: {
  bytes?: Buffer; name?: string; type?: string; senderName?: string; paidAt?: string; extra?: Record<string, string>;
} = {}): FormData {
  const form = new FormData();
  if (options.bytes) form.append("proof", fileOf(options.bytes, options.name ?? "bukti.jpg", options.type ?? "image/jpeg"));
  form.append("senderName", options.senderName ?? "Budi Santoso");
  if (options.paidAt) form.append("paidAt", options.paidAt);
  for (const [key, value] of Object.entries(options.extra ?? {})) form.append(key, value);
  return form;
}

async function submitProof(who: "A" | "B" | "C" | "D", options: Parameters<typeof proofForm>[0] = {}) {
  return callForm(cookies[who], proofForm({ bytes: dirtyJpeg(), ...options }));
}

let idA = "";
let codeA = "";
let idB = "";
let idD = "";

before(async () => {
  const db = await ensureAuthTables();
  // Run growth migration BEFORE inserting test users so they are new (non-exempt) accounts.
  await growthDatabase();
  const now = new Date().toISOString();
  const people = [
    ["google:akun-a", "akun-a@test.local", "Akun A", tokens.A],
    ["google:akun-b", "akun-b@test.local", "Akun B", tokens.B],
    ["google:akun-c", "akun-c@test.local", "Akun C", tokens.C],
    ["google:akun-d", "akun-d@test.local", "Akun D", tokens.D],
  ] as const;
  await db.batch([
    ...people.map(([id, email, name]) => ({
      sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,'',?,?)",
      args: [id, email, name, now, now],
    })),
    ...people.map(([, , , token]) => ({
      sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)",
      args: [sha(token), `google:akun-${token === tokens.A ? "a" : token === tokens.B ? "b" : token === tokens.C ? "c" : "d"}`, Date.now() + 86_400_000, now],
    })),
  ], "write");
  await createAdminUser("super.admin", "password-admin-panjang-123", "super_admin", "Super Admin");
  await createAdminUser("analyst.admin", "password-analyst-123", "analyst", "Analyst");
  const superSession = await login("super.admin", "password-admin-panjang-123", "10.0.0.1");
  const analystSession = await login("analyst.admin", "password-analyst-123", "10.0.0.2");
  assert.ok(superSession && analystSession);
  superCookie = `${ADMIN_COOKIE}=${superSession.token}`;
  analystCookie = `${ADMIN_COOKIE}=${analystSession.token}`;
  for (const [who, storeName] of [["A", "Warung A"], ["B", "Warung B"], ["C", "Warung C"], ["D", "Warung D"]] as const) {
    const res = await callCookie(cookies[who], "PUT", "v1/settings/profile", {
      name: storeName, openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true,
    });
    assert.equal(res.status, 200, `profile ${who}`);
  }
  const storeD = storeIdForUser("google:akun-d");
  await db.execute({
    sql: `INSERT INTO store_access(store_id,user_id,expires_at,revoked_at,revoke_reason,updated_at) VALUES (?,?,?,'','',?)
          ON CONFLICT(store_id) DO UPDATE SET expires_at=excluded.expires_at`,
    args: [storeD, "google:akun-d", new Date(Date.now() - 86_400_000).toISOString(), now],
  });
});

after(async () => {
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("admin auth, editable package config, and QRIS replacement work without redeploy", async () => {
  assert.equal((await callAdmin(adminPaymentsGet, "", "/api/admin/payments")).status, 401);
  assert.equal((await callAdmin(adminPaymentsGet, cookies.A, "/api/admin/payments")).status, 401);
  assert.equal((await callAdmin(adminPaymentsGet, analystCookie, "/api/admin/payments")).status, 403);
  const first = await callAdmin(adminPaymentsGet, superCookie, "/api/admin/payments");
  assert.equal(first.status, 200);
  const config0 = (first.data as { config: Record<string, unknown> }).config;
  assert.equal(config0.name, "Paket 1");
  assert.equal(config0.price, 100000);
  assert.equal(config0.days, 30);
  assert.equal(config0.waNumber, "6285745406075");
  assert.equal(config0.qrisUrl, "/payments/qris-webkitin.jpg");
  assert.equal((config0.features as string[]).length, 4);
  assert.equal((first.data as { summary: { pendingCount: number } }).summary.pendingCount, 0);

  // Auth and validation on admin config/QRIS routes
  assert.equal((await callAdmin(adminConfigPatch, "", "/api/admin/payments/config", { method: "PATCH", body: JSON.stringify({ name: "X", price: 1000, days: 1, features: "A", waNumber: "62812345678" }) })).status, 401);
  assert.equal((await callAdmin(adminConfigPatch, analystCookie, "/api/admin/payments/config", { method: "PATCH", body: JSON.stringify({ name: "X", price: 1000, days: 1, features: "A", waNumber: "62812345678" }) })).status, 403);
  const badPrice = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH", body: JSON.stringify({ name: "Paket 1", price: 500, days: 30, features: DEFAULT_FEATURES, waNumber: "6285745406075" }),
  });
  assert.equal(badPrice.status, 400);
  const badDays = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH", body: JSON.stringify({ name: "Paket 1", price: 100000, days: 0, features: DEFAULT_FEATURES, waNumber: "6285745406075" }),
  });
  assert.equal(badDays.status, 400);
  const badWa = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH", body: JSON.stringify({ name: "Paket 1", price: 100000, days: 30, features: DEFAULT_FEATURES, waNumber: "12" }),
  });
  assert.equal(badWa.status, 400);
  const updated = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH",
    body: JSON.stringify({ name: "Paket Hemat", price: 100000, days: 30, features: "Akses penuh semua fitur\nLaporan laba harian", waNumber: "0857-4540-6075" }),
  });
  assert.equal(updated.status, 200);
  const updatedConfig = (updated.data as { config: { name: string; waNumber: string; features: string[] } }).config;
  assert.equal(updatedConfig.name, "Paket Hemat");
  assert.equal(updatedConfig.waNumber, "6285745406075");
  assert.deepEqual(updatedConfig.features, ["Akses penuh semua fitur", "Laporan laba harian"]);
  const seenByUser = await callCookie(cookies.A, "GET", "v1/payments");
  assert.equal(seenByUser.status, 200);
  assert.equal((seenByUser.data as { config: { name: string } }).config.name, "Paket Hemat");
  // Restore default package text for the remaining tests.
  const restored = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH",
    body: JSON.stringify({ name: "Paket 1", price: 100000, days: 30, features: DEFAULT_FEATURES, waNumber: "6285745406075" }),
  });
  assert.equal(restored.status, 200);

  // Default QRIS is untouched original bytes; replacement is metadata-stripped and stored in the DB.
  const defaultQris = await callRaw(cookies.A, "GET", "v1/payments/qris");
  assert.equal(defaultQris.status, 200);
  assert.equal(defaultQris.headers.get("content-type"), "image/jpeg");
  assert.equal(sha(defaultQris.bytes), sha(qrisJpeg));
  assert.equal((await callAdmin(adminQrisGet, superCookie, "/api/admin/payments/qris")).status, 200);
  assert.equal((await callAdmin(adminQrisPost, analystCookie, "/api/admin/payments/qris", { method: "POST", body: new FormData() })).status, 403);
  const fakeQris = new FormData();
  fakeQris.append("qris", fileOf(Buffer.from("<html>not qr</html>"), "qris.jpg", "image/jpeg"));
  assert.equal((await callAdmin(adminQrisPost, superCookie, "/api/admin/payments/qris", { method: "POST", body: fakeQris })).status, 415);
  const newQris = new FormData();
  newQris.append("qris", fileOf(dirtyPng(), "qris.png", "image/png"));
  const replaced = await callAdmin(adminQrisPost, superCookie, "/api/admin/payments/qris", { method: "POST", body: newQris });
  assert.equal(replaced.status, 200);
  const replacedConfig = (replaced.data as { config: { hasCustomQris: boolean; qrisUrl: string; qrisUpdatedAt: string } }).config;
  assert.equal(replacedConfig.hasCustomQris, true);
  assert.match(replacedConfig.qrisUrl, /^\/api\/v1\/payments\/qris\?v=/);
  const customQris = await callRaw(cookies.A, "GET", replacedConfig.qrisUrl.replace(/^\/api\//, ""));
  assert.equal(customQris.status, 200);
  assert.equal(customQris.headers.get("content-type"), "image/png");
  assert.ok(!customQris.bytes.includes(Buffer.from("eXIf")));
  assert.ok(!customQris.bytes.includes(Buffer.from("GPS-PRIVATE")));
  const adminCustomQris = await callAdmin(adminQrisGet, superCookie, "/api/admin/payments/qris");
  assert.equal(adminCustomQris.status, 200);
});

test("payment page works for none and expired accounts; uploads validate type/size, ignore client price, and stay pending", async () => {
  const aOverview = await callCookie(cookies.A, "GET", "v1/payments");
  assert.equal(aOverview.status, 200);
  const overview = aOverview.data as {
    config: { name: string; price: number; days: number; features: string[]; qrisUrl: string };
    account: { storeName: string; email: string };
    latest: unknown; pending: unknown; history: unknown[];
  };
  assert.equal(overview.config.name, "Paket 1");
  assert.equal(overview.config.price, 100000);
  assert.equal(overview.config.days, 30);
  assert.match(overview.config.qrisUrl, /^\/api\/v1\/payments\/qris\?v=/);
  assert.equal(overview.account.storeName, "Warung A");
  assert.equal(overview.account.email, "akun-a@test.local");
  assert.equal(overview.latest, null);
  assert.equal(overview.pending, null);
  assert.deepEqual(overview.history, []);

  // A new/no-access account can submit (payment endpoints are exempt from the feature write gate).
  assert.equal((await callForm(cookies.A, proofForm({ senderName: "Budi Santoso" }))).status, 400, "missing proof");
  assert.equal((await submitProof("A", { bytes: Buffer.from("plain text renamed to bukti.jpg"), type: "image/jpeg" })).status, 415);
  assert.equal((await submitProof("A", { bytes: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024)]) })).status, 413);
  assert.equal((await submitProof("A", { senderName: "B" })).status, 400, "sender name too short");

  const submitted = await submitProof("A", {
    senderName: "Budi Santoso", paidAt: "2026-12-28T09:15",
    extra: { amount: "1", price: "1", days: "999", status: "approved" },
  });
  assert.equal(submitted.status, 201);
  const subA = submitted.data as {
    id: string; code: string; amount: number; days: number; packageName: string; status: string;
    senderName: string; paidAt: string; proofSize: number; proofUrl: string; whatsappUrl: string;
  };
  assert.match(subA.code, /^SB-[0-9A-F]{8}$/);
  assert.equal(subA.amount, 50000, "client amount ignored; server first-payment promo price used");
  assert.equal(subA.days, 30);
  assert.equal(subA.packageName, "Paket 1");
  assert.equal(subA.status, "pending");
  assert.equal(subA.senderName, "Budi Santoso");
  assert.equal(subA.paidAt, "2026-12-28T02:15:00.000Z", "WIB datetime-local converted to ISO");
  assert.ok(subA.proofSize > 0);
  idA = subA.id; codeA = subA.code;

  // Proof never auto-activates the account.
  const accessAfter = await callCookie(cookies.A, "GET", "v1/access");
  const accessA = (accessAfter.data as { access: { status: string; active: boolean; remainingDays: number } }).access;
  assert.equal(accessA.status, "none");
  assert.equal(accessA.active, false);
  assert.equal(accessA.remainingDays, 0);

  // One pending submission per account.
  assert.equal((await submitProof("A", { bytes: tinyHeic, name: "bukti.heic", type: "image/heic" })).status, 409);

  // Exact WhatsApp button link/message.
  const pendingView = (await callCookie(cookies.A, "GET", "v1/payments")).data as { pending: { code: string; whatsappUrl: string } };
  const waUrl = new URL(pendingView.pending.whatsappUrl);
  assert.equal(waUrl.origin + waUrl.pathname, "https://wa.me/6285745406075");
  assert.equal(
    waUrl.searchParams.get("text"),
    `Halo admin sebut.id, saya sudah melakukan pembayaran Paket 1 sebesar Rp50.000. Nama usaha: Warung A. Email akun: akun-a@test.local. Kode pembayaran: ${codeA}. Mohon dicek dan diaktifkan ya. Terima kasih.`,
  );

  // Proof access: owner and super admin only, no public cache, EXIF removed.
  const ownProof = await callRaw(cookies.A, "GET", `v1/payments/${idA}/proof`);
  assert.equal(ownProof.status, 200);
  assert.equal(ownProof.headers.get("content-type"), "image/jpeg");
  assert.match(ownProof.headers.get("cache-control") ?? "", /private/);
  assert.match(ownProof.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(ownProof.headers.get("x-content-type-options"), "nosniff");
  assert.ok(!ownProof.bytes.includes(Buffer.from(EXIF_MARKER)));
  assert.equal(ownProof.bytes[0], 0xff);
  assert.equal(ownProof.bytes[1], 0xd8);
  assert.equal((await callRaw(cookies.B, "GET", `v1/payments/${idA}/proof`)).status, 404, "account B cannot open A's proof");
  assert.equal((await callRaw("", "GET", `v1/payments/${idA}/proof`)).status, 401, "anonymous proof access rejected");
  assert.equal((await callAdmin(adminProofGet, "", `/api/admin/payments/${idA}/proof`, {}, idA)).status, 401);
  assert.equal((await callAdmin(adminProofGet, cookies.A, `/api/admin/payments/${idA}/proof`, {}, idA)).status, 401);
  assert.equal((await callAdmin(adminProofGet, analystCookie, `/api/admin/payments/${idA}/proof`, {}, idA)).status, 403);
  const adminProof = await callAdmin(adminProofGet, superCookie, `/api/admin/payments/${idA}/proof`, {}, idA);
  assert.equal(adminProof.status, 200);

  // Account B gets an isolated empty payment list; client price cannot override server price.
  const bBefore = (await callCookie(cookies.B, "GET", "v1/payments")).data as { latest: unknown; pending: unknown; history: unknown[] };
  assert.equal(bBefore.latest, null);
  assert.equal(bBefore.pending, null);
  assert.deepEqual(bBefore.history, []);
  const config125 = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH", body: JSON.stringify({ name: "Paket 1", price: 125000, days: 30, features: DEFAULT_FEATURES, waNumber: "6285745406075" }),
  });
  assert.equal(config125.status, 200);
  const submittedB = await submitProof("B", { extra: { amount: "1000", price: "1000" } });
  assert.equal(submittedB.status, 201);
  const subB = submittedB.data as { id: string; amount: number };
  assert.equal(subB.amount, 62500, "server price wins over client amount; 50% first-payment promo from Rp125.000");
  idB = subB.id;
  const aStillOriginal = (await callCookie(cookies.A, "GET", "v1/payments")).data as { pending: { amount: number } };
  assert.equal(aStillOriginal.pending.amount, 50000, "pending snapshot keeps the price at submission time");
  const configBack = await callAdmin(adminConfigPatch, superCookie, "/api/admin/payments/config", {
    method: "PATCH", body: JSON.stringify({ name: "Paket 1", price: 100000, days: 30, features: DEFAULT_FEATURES, waNumber: "6285745406075" }),
  });
  assert.equal(configBack.status, 200);

  // Expired account can still open the payment page and upload (HEIC converted to JPEG); it stays expired until approved.
  const dView = await callCookie(cookies.D, "GET", "v1/payments");
  assert.equal(dView.status, 200);
  const dSubmit = await submitProof("D", { bytes: tinyHeic, name: "bukti.heic", type: "image/heic", senderName: "Dewi" });
  assert.equal(dSubmit.status, 201);
  const subD = dSubmit.data as { id: string; status: string };
  assert.equal(subD.status, "pending");
  idD = subD.id;
  const dProof = await callRaw(cookies.D, "GET", `v1/payments/${idD}/proof`);
  assert.equal(dProof.status, 200);
  assert.equal(dProof.headers.get("content-type"), "image/jpeg");
  const dAccess = (await callCookie(cookies.D, "GET", "v1/access")).data as { access: { status: string; active: boolean } };
  assert.equal(dAccess.access.status, "expired");
  assert.equal(dAccess.access.active, false);
  assert.equal((await submitProof("D")).status, 409, "D already has a pending payment");
});

test("approval extends access once with reviewer recorded; double approval and renewal are safe", async () => {
  const adminList = await callAdmin(adminPaymentsGet, superCookie, "/api/admin/payments");
  assert.equal(adminList.status, 200);
  const listed = adminList.data as {
    items: Array<Record<string, unknown>>;
    summary: { pendingCount: number; approvedAmount: number; approvedCount: number };
  };
  assert.equal(listed.summary.pendingCount, 3);
  assert.equal(listed.summary.approvedAmount, 0);
  const itemA = listed.items.find((item) => item.id === idA);
  assert.ok(itemA);
  assert.equal(itemA.userName, "Akun A");
  assert.equal(itemA.storeName, "Warung A");
  assert.equal(itemA.email, "akun-a@test.local");
  assert.ok(JSON.stringify(itemA).includes("akun-a@test.local"), "admin list shows full email");
  assert.equal(itemA.amount, 50000);
  assert.equal(itemA.senderName, "Budi Santoso");
  assert.equal(itemA.adminProofUrl, `/api/admin/payments/${idA}/proof`);
  assert.equal(itemA.proof_data, undefined, "proof blob is never listed");

  const approveA = await callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${idA}/approve`, { method: "POST", body: JSON.stringify({}) }, idA);
  assert.equal(approveA.status, 200);
  const approvedA = approveA.data as {
    payment: { status: string; reviewedBy: string; reviewedAt: string; grantEndsAt: string };
    access: { status: string; active: boolean; source: string; remainingDays: number; endsAt: string };
  };
  assert.equal(approvedA.payment.status, "approved");
  assert.equal(approvedA.payment.reviewedBy, "super.admin");
  assert.ok(Date.parse(approvedA.payment.reviewedAt) > 0);
  assert.equal(approvedA.access.status, "active");
  assert.equal(approvedA.access.active, true);
  assert.equal(approvedA.access.source, "payment");
  assert.equal(approvedA.access.remainingDays, 30);
  assert.equal(approvedA.payment.grantEndsAt, approvedA.access.endsAt);

  // Double-click approve: second attempt is rejected and never adds days again.
  const approveAgain = await callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${idA}/approve`, { method: "POST", body: JSON.stringify({}) }, idA);
  assert.equal(approveAgain.status, 409);
  assert.match(String((approveAgain.data as { error: string }).error), /sudah diaktifkan/i);
  const aAccess = (await callCookie(cookies.A, "GET", "v1/access")).data as { access: { remainingDays: number; endsAt: string } };
  assert.equal(aAccess.access.remainingDays, 30);
  assert.equal(aAccess.access.endsAt, approvedA.access.endsAt);
  const db = await growthDatabase();
  const grantsA = await db.execute({ sql: "SELECT count(*) AS n FROM access_grants WHERE kind='payment' AND source_id=?", args: [idA] });
  assert.equal(Number(grantsA.rows[0].n), 1);
  assert.equal((await callAdmin(adminApprovePost, superCookie, "/api/admin/payments/unknown/approve", { method: "POST", body: JSON.stringify({}) }, "unknown")).status, 404);
  const rejectApproved = await callAdmin(adminRejectPost, superCookie, `/api/admin/payments/${idA}/reject`, { method: "POST", body: JSON.stringify({ reason: "coba tolak" }) }, idA);
  assert.equal(rejectApproved.status, 409);

  // Concurrent double-click on B: exactly one approval wins, one access grant is created.
  const [b1, b2] = await Promise.all([
    callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${idB}/approve`, { method: "POST", body: JSON.stringify({}) }, idB),
    callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${idB}/approve`, { method: "POST", body: JSON.stringify({}) }, idB),
  ]);
  assert.deepEqual([b1.status, b2.status].sort(), [200, 409]);
  const bAccess1 = (await callCookie(cookies.B, "GET", "v1/access")).data as { access: { status: string; active: boolean; remainingDays: number; endsAt: string } };
  assert.equal(bAccess1.access.status, "active");
  assert.equal(bAccess1.access.remainingDays, 30);
  const grantsB = await db.execute({ sql: "SELECT count(*) AS n FROM access_grants WHERE kind='payment' AND source_id=?", args: [idB] });
  assert.equal(Number(grantsB.rows[0].n), 1);

  // Renewal while active: buying again adds days to the remaining end date instead of overriding it.
  const renewal = await submitProof("B", { senderName: "Akun B" });
  assert.equal(renewal.status, 201);
  const renewalId = (renewal.data as { id: string }).id;
  assert.equal((renewal.data as { amount: number }).amount, 100000);
  const renewalApprove = await callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${renewalId}/approve`, { method: "POST", body: JSON.stringify({}) }, renewalId);
  assert.equal(renewalApprove.status, 200);
  const bAccess2 = (await callCookie(cookies.B, "GET", "v1/access")).data as { access: { remainingDays: number; endsAt: string } };
  assert.equal(bAccess2.access.remainingDays, 60);
  assert.equal(Date.parse(bAccess2.access.endsAt) - Date.parse(bAccess1.access.endsAt), 30 * 86_400_000);
  const bHistory = (await callCookie(cookies.B, "GET", "v1/payments")).data as { history: Array<{ status: string; amount: number }> };
  assert.equal(bHistory.history.length, 2);
  assert.ok(bHistory.history.every((item) => item.status === "approved"));
  assert.deepEqual(bHistory.history.map((item) => item.amount).sort((a, b) => a - b), [62500, 100000]);
});

test("rejection needs a reason, stays inactive, allows resubmission, and uploads are rate-limited", async () => {
  assert.equal((await callAdmin(adminRejectPost, superCookie, `/api/admin/payments/${idD}/reject`, { method: "POST", body: JSON.stringify({ reason: "" }) }, idD)).status, 400);
  assert.equal((await callAdmin(adminRejectPost, superCookie, `/api/admin/payments/${idD}/reject`, { method: "POST", body: JSON.stringify({ reason: "x" }) }, idD)).status, 400);
  const rejected = await callAdmin(adminRejectPost, superCookie, `/api/admin/payments/${idD}/reject`, { method: "POST", body: JSON.stringify({ reason: "Nominal tidak sesuai" }) }, idD);
  assert.equal(rejected.status, 200);
  const rejectedItem = (rejected.data as { payment: { status: string; rejectReason: string; reviewedBy: string; reviewedAt: string } }).payment;
  assert.equal(rejectedItem.status, "rejected");
  assert.equal(rejectedItem.rejectReason, "Nominal tidak sesuai");
  assert.equal(rejectedItem.reviewedBy, "super.admin");
  assert.ok(Date.parse(rejectedItem.reviewedAt) > 0);
  const dAccess = (await callCookie(cookies.D, "GET", "v1/access")).data as { access: { status: string; active: boolean } };
  assert.equal(dAccess.access.status, "expired");
  assert.equal(dAccess.access.active, false);
  assert.equal((await callAdmin(adminApprovePost, superCookie, `/api/admin/payments/${idD}/approve`, { method: "POST", body: JSON.stringify({}) }, idD)).status, 409, "rejected cannot be approved");

  // D already has submission #1; resubmit #2..#5 then the 6th within 24h is rate-limited.
  let lastId = idD;
  for (let index = 2; index <= 5; index++) {
    const again = await submitProof("D", { bytes: tinyHeic, name: "bukti.heic", type: "image/heic", senderName: "Dewi" });
    assert.equal(again.status, 201, `resubmission #${index}`);
    lastId = (again.data as { id: string }).id;
    const rejectAgain = await callAdmin(adminRejectPost, superCookie, `/api/admin/payments/${lastId}/reject`, { method: "POST", body: JSON.stringify({ reason: `Bukti kurang jelas (${index})` }) }, lastId);
    assert.equal(rejectAgain.status, 200);
  }
  const limited = await submitProof("D", { bytes: tinyHeic, name: "bukti.heic", type: "image/heic", senderName: "Dewi" });
  assert.equal(limited.status, 429);
  assert.match(String((limited.data as { error: string }).error), /Batas unggahan/i);
  assert.ok(Number(limited.res.headers.get("retry-after")) > 0);
  const db = await growthDatabase();
  const countD = await db.execute({ sql: "SELECT count(*) AS n FROM payment_submissions WHERE user_id=?", args: ["google:akun-d"] });
  assert.equal(Number(countD.rows[0].n), 5);

  // Another account can still submit: the limit is per account, not global.
  const submitC = await submitProof("C", { senderName: "Citra" });
  assert.equal(submitC.status, 201);
  assert.equal((submitC.data as { status: string }).status, "pending");
  const viewD = await callCookie(cookies.D, "GET", "v1/payments");
  assert.equal(viewD.status, 200);
  const dView = viewD.data as { pending: unknown; latest: { status: string; rejectReason: string }; history: Array<{ status: string }> };
  assert.equal(dView.pending, null);
  assert.equal(dView.latest.status, "rejected");
  assert.equal(dView.latest.rejectReason, "Bukti kurang jelas (5)");
  assert.equal(dView.history.length, 5);
});

test("real QRIS income summary is separate from demo stores and matches approved payments", async () => {
  const db = await growthDatabase();
  const view = await callAdmin(adminPaymentsGet, superCookie, "/api/admin/payments");
  assert.equal(view.status, 200);
  const summary = (view.data as { summary: { approvedAmount: number; approvedCount: number; pendingCount: number; rejectedCount: number; totalCount: number } }).summary;
  assert.equal(summary.approvedAmount, 212500, "A 50k promo + B 62.5k promo + B renewal 100k");
  assert.equal(summary.approvedCount, 3);
  assert.equal(summary.pendingCount, 1, "C pending");
  assert.equal(summary.rejectedCount, 5, "D rejected uploads");
  assert.equal(summary.totalCount, 9);
  assert.deepEqual(await getPaymentSummaryReal(), summary);

  // Mark B's store as demo: its payments remain in the list but drop out of the income summary.
  const storeB = storeIdForUser("google:akun-b");
  await db.execute({ sql: "UPDATE stores SET is_demo=1 WHERE id=?", args: [storeB] });
  const afterDemo = await callAdmin(adminPaymentsGet, superCookie, "/api/admin/payments");
  const demoSummary = (afterDemo.data as { summary: { approvedAmount: number; approvedCount: number; pendingCount: number; rejectedCount: number; totalCount: number }; items: Array<{ isDemo: boolean }> }).summary;
  assert.equal(demoSummary.approvedAmount, 50000, "demo store's 162.5k excluded");
  assert.equal(demoSummary.approvedCount, 1);
  assert.equal(demoSummary.rejectedCount, 5);
  assert.equal(demoSummary.pendingCount, 1);
  assert.equal(demoSummary.totalCount, 7, "A approved + C pending + 5 D rejected; B demo excluded");
  const items = (afterDemo.data as { items: Array<{ storeId: string; isDemo: boolean }> }).items;
  assert.ok(items.some((item) => item.storeId === storeB && item.isDemo === true), "demo payment still visible in admin history with demo flag");
  assert.equal((await getPaymentSummaryReal()).approvedAmount, 50000);
  await db.execute({ sql: "UPDATE stores SET is_demo=0 WHERE id=?", args: [storeB] });
  assert.equal((await getPaymentSummaryReal()).approvedAmount, 212500);
});

test("payment audit trail records admin actions without logging proof data or personal details", async () => {
  const db = await database();
  const logs = await db.execute("SELECT action, target, admin_username FROM access_log ORDER BY id");
  const actions = new Set(logs.rows.map((row) => String(row.action)));
  for (const action of ["view.payments", "view.payment_proof", "payment.config.update", "payment.qris.update", "payment.approve", "payment.reject"]) {
    assert.ok(actions.has(action), `audit action ${action}`);
  }
  const serialized = JSON.stringify(logs.rows);
  assert.ok(!serialized.includes("Budi Santoso"), "sender name not in admin log");
  assert.ok(!serialized.includes("akun-a@test.local"), "full email not in admin log");
  assert.ok(!serialized.includes("EXIF-PRIVATE"), "proof bytes not in admin log");
  const approveRows = logs.rows.filter((row) => String(row.action) === "payment.approve");
  assert.ok(approveRows.some((row) => String(row.admin_username) === "super.admin" && String(row.target).includes(codeA)));
  // Payment data tables never leak proof blobs into list queries; DB stores only stripped proof bytes.
  const raw = await db.execute({ sql: "SELECT proof_mime, proof_data FROM payment_submissions WHERE id=?", args: [idA] });
  const bytes = Buffer.from(raw.rows[0].proof_data as ArrayBuffer);
  assert.ok(!bytes.includes(Buffer.from(EXIF_MARKER)));
});
