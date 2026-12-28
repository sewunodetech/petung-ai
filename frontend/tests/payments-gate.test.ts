import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { GET, POST, PUT, PATCH, DELETE } from "../src/app/api/[...path]/route";
import { database } from "../src/lib/server/db";
import { ensureAuthTables } from "../src/lib/server/auth";
import { growthDatabase } from "../src/lib/server/growth/db";
import { createAdminUser } from "../src/lib/server/admin/auth";
import { isPaymentAdminReady } from "../src/lib/server/growth/payments";

const folder = mkdtempSync(path.join(tmpdir(), "sebut-payments-gate-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: `file:${folder}/gate.db`,
  GOOGLE_CLIENT_ID: "gate-client",
  GOOGLE_CLIENT_SECRET: "gate-secret",
  LOGIN_ACCESS_MODE: "open",
  ALLOWED_LOGIN_EMAILS: "",
});
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_USERNAME;
delete process.env.ACCESS_ENFORCEMENT_ENABLED;
delete process.env.AUTH_COOKIE_DOMAIN;

const token = "g".repeat(48);
const cookie = `petung_session=${token}`;
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
async function callCookie(method: Method, endpoint: string, body?: unknown) {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await ({ GET, POST, PUT, PATCH, DELETE } as const)[method](new Request(`http://localhost/api/${endpoint}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), { params: Promise.resolve({ path: endpoint.split("?")[0].split("/") }) });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}
async function submitProof() {
  const form = new FormData();
  form.append("proof", new File([Uint8Array.from(tinyPng).buffer], "bukti.png", { type: "image/png" }));
  form.append("senderName", "Pengguna Uji");
  const res = await POST(new Request("http://localhost/api/v1/payments", {
    method: "POST", headers: { cookie, origin: "http://localhost" }, body: form,
  }), { params: Promise.resolve({ path: ["v1", "payments"] }) });
  return { status: res.status, data: await res.json().catch(() => ({})) as { error?: string; status?: string } };
}

before(async () => {
  const db = await ensureAuthTables();
  await growthDatabase(); // migrations before inserting user -> non-exempt account
  const now = new Date().toISOString();
  await db.batch([
    { sql: "INSERT INTO users(id,email,name,picture,created_at,last_login_at) VALUES (?,?,?,'',?,?)", args: ["google:gate-u", "gate-u@test.local", "Gate User", now, now] },
    { sql: "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)", args: [createHash("sha256").update(token).digest("hex"), "google:gate-u", Date.now() + 86_400_000, now] },
  ], "write");
  const profile = await callCookie("PUT", "v1/settings/profile", { name: "Warung Gate", openingTime: "07:00", closingTime: "21:00", whatsappNumber: "", onboardingComplete: true });
  assert.equal(profile.status, 200);
});

after(async () => {
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_USERNAME;
  (await database()).close();
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
});

test("QRIS package stays closed until an admin can sign in (ADMIN_PASSWORD valid or active DB admin); submissions rejected 503", async () => {
  // No env password, no admin account -> closed.
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_USERNAME;
  assert.equal(await isPaymentAdminReady(), false);
  const closedAccess = await callCookie("GET", "v1/access");
  assert.equal(closedAccess.status, 200);
  assert.equal((closedAccess.data as { paymentsOpen: boolean }).paymentsOpen, false);
  const closedPayments = await callCookie("GET", "v1/payments");
  assert.equal(closedPayments.status, 200);
  const closedData = closedPayments.data as { paymentsOpen: boolean; config: { name: string; price: number } };
  assert.equal(closedData.paymentsOpen, false);
  const blocked = await submitProof();
  assert.equal(blocked.status, 503);
  assert.match(String(blocked.data.error), /Paket berbayar segera dibuka/);
  const db = await database();
  const count0 = await db.execute("SELECT count(*) AS n FROM payment_submissions");
  assert.equal(Number(count0.rows[0].n), 0, "no payment submission may be stored while closed");

  // ADMIN_PASSWORD shorter than 12 chars or invalid username keeps it closed.
  process.env.ADMIN_PASSWORD = "pendek";
  assert.equal(await isPaymentAdminReady(), false);
  assert.equal((await submitProof()).status, 503);
  process.env.ADMIN_PASSWORD = "password-admin-panjang-123";
  process.env.ADMIN_USERNAME = "bad user!";
  assert.equal(await isPaymentAdminReady(), false);
  assert.equal((await submitProof()).status, 503);
  delete process.env.ADMIN_USERNAME;
  assert.equal(await isPaymentAdminReady(), true);

  // Valid ADMIN_PASSWORD (same rule as admin login): access overview + payments API open and submission works.
  const openAccess = await callCookie("GET", "v1/access");
  assert.equal((openAccess.data as { paymentsOpen: boolean }).paymentsOpen, true);
  const openPayments = await callCookie("GET", "v1/payments");
  assert.equal((openPayments.data as { paymentsOpen: boolean }).paymentsOpen, true);
  const accepted = await submitProof();
  assert.equal(accepted.status, 201);
  assert.equal(accepted.data.status, "pending");

  // Removing env closes again if there is no admin account yet.
  delete process.env.ADMIN_PASSWORD;
  assert.equal(await isPaymentAdminReady(), false);
  assert.equal((await callCookie("GET", "v1/access")).data && ((await callCookie("GET", "v1/access")).data as { paymentsOpen: boolean }).paymentsOpen, false);

  // An active DB admin account also opens the gate; a disabled account closes it again.
  await createAdminUser("lokal.admin", "password-admin-lokal-123", "super_admin", "Admin Lokal");
  assert.equal(await isPaymentAdminReady(), true);
  assert.equal(((await callCookie("GET", "v1/payments")).data as { paymentsOpen: boolean }).paymentsOpen, true);
  await db.execute("UPDATE admin_users SET disabled=1 WHERE username='lokal.admin'");
  assert.equal(await isPaymentAdminReady(), false);
  assert.equal(((await callCookie("GET", "v1/payments")).data as { paymentsOpen: boolean }).paymentsOpen, false);
});
