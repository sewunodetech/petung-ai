import "server-only";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ApiError, fields, object } from "../http";
import type { StoreContext } from "../tenancy";
import { serializeWrite } from "../write-queue";
import { applyGrant, getAccessState, type AccessState, type GrantResult } from "./access";
import { growthDatabase, type SqlExecutor } from "./db";
import { DEFAULT_PAYMENT_CONFIG } from "../migrations/payments-v1";
import { migrateAdminMetricsV1 } from "../migrations/admin-metrics-v1";
import { adminDatabase } from "../admin/db";
import { MAX_PROOF_BYTES, sanitizeImage, sha256Hex } from "../payment-image";
import { rewardReferralForFirstPurchaseInTx } from "./referral";
import { DAY_MS, maskPhone, newId } from "./util";
import { buildPaymentPromoState, FIRST_PAYMENT_PROMO, type PaymentPromoState } from "../../payment-promo";

export const PAYMENTS_SOON_MESSAGE = "Paket berbayar segera dibuka";

/**
 * Paid QRIS packages stay closed until an admin can actually sign in:
 * either ADMIN_PASSWORD (>=12 chars, same rule as admin login) is set in the environment,
 * or the admin_users table has at least one enabled admin account.
 */
export async function isPaymentAdminReady(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const password = env.ADMIN_PASSWORD ?? "";
  const username = (env.ADMIN_USERNAME || "admin").trim().toLowerCase();
  if (password.length >= 12 && /^[a-z0-9._-]{3,40}$/.test(username)) return true;
  try {
    const db = await adminDatabase();
    const row = (await db.execute({ sql: "SELECT 1 FROM admin_users WHERE disabled=0 LIMIT 1", args: [] })).rows[0];
    return Boolean(row);
  } catch {
    return false;
  }
}

export const PAYMENT_UPLOAD_LIMIT = 5;
export const PAYMENT_UPLOAD_WINDOW_MS = 24 * 60 * 60_000;
export const PAYMENT_QRIS_DEFAULT_PATH = "/payments/qris-webkitin.jpg";

export type PaymentStatus = "pending" | "approved" | "rejected";

type Row = Record<string, unknown>;
type ConfigRow = {
  id: string; name: string; price: number; days: number; features: string; wa_number: string;
  qris_mime: string; qris_data: Uint8Array | null; qris_updated_at: string; updated_at: string; updated_by: string;
};

export interface PaymentConfigPublic {
  id: string;
  name: string;
  price: number;
  days: number;
  features: string[];
  waNumber: string;
  qrisUrl: string;
  hasCustomQris: boolean;
  qrisUpdatedAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PaymentSubmissionUser {
  id: string;
  code: string;
  packageName: string;
  amount: number;
  days: number;
  status: PaymentStatus;
  senderName: string;
  paidAt: string;
  createdAt: string;
  reviewedAt: string;
  rejectReason: string;
  proofUrl: string;
  proofSize: number;
  whatsappUrl: string;
  grantEndsAt: string;
}

export interface PaymentSubmissionAdmin extends Omit<PaymentSubmissionUser, "whatsappUrl"> {
  storeId: string;
  userId: string;
  userName: string;
  email: string;
  phoneMasked: string;
  storeName: string;
  isDemo: boolean;
  reviewedBy: string;
  grantId: string;
  proofSha256: string;
  adminProofUrl: string;
}

export interface PaymentSummary {
  approvedAmount: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  totalCount: number;
}

export function bytesFromDb(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return new Uint8Array();
}

function parseFeatures(value: unknown): string[] {
  return String(value ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

function toConfig(row: ConfigRow | undefined): ConfigRow {
  if (row) return row;
  return {
    id: DEFAULT_PAYMENT_CONFIG.id, name: DEFAULT_PAYMENT_CONFIG.name, price: DEFAULT_PAYMENT_CONFIG.price,
    days: DEFAULT_PAYMENT_CONFIG.days, features: DEFAULT_PAYMENT_CONFIG.features, wa_number: DEFAULT_PAYMENT_CONFIG.waNumber,
    qris_mime: "", qris_data: null, qris_updated_at: "", updated_at: "", updated_by: "default",
  };
}

async function readConfigRow(executor: SqlExecutor): Promise<ConfigRow> {
  const row = (await executor.execute({ sql: "SELECT * FROM payment_config WHERE id='paket_1'", args: [] })).rows[0] as unknown as Row | undefined;
  if (!row) return toConfig(undefined);
  const data = row.qris_data === null || row.qris_data === undefined ? null : bytesFromDb(row.qris_data);
  return {
    id: String(row.id), name: String(row.name), price: Number(row.price), days: Number(row.days),
    features: String(row.features ?? ""), wa_number: String(row.wa_number ?? ""),
    qris_mime: String(row.qris_mime ?? ""), qris_data: data && data.length ? data : null,
    qris_updated_at: String(row.qris_updated_at ?? ""), updated_at: String(row.updated_at ?? ""), updated_by: String(row.updated_by ?? ""),
  };
}

function publicConfig(row: ConfigRow): PaymentConfigPublic {
  const custom = Boolean(row.qris_data?.length);
  return {
    id: row.id, name: row.name, price: row.price, days: row.days,
    features: parseFeatures(row.features), waNumber: row.wa_number,
    qrisUrl: custom ? `/api/v1/payments/qris?v=${encodeURIComponent(row.qris_updated_at || row.updated_at || "1")}` : PAYMENT_QRIS_DEFAULT_PATH,
    hasCustomQris: custom, qrisUpdatedAt: row.qris_updated_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
  };
}

export async function getPublicPaymentConfig(): Promise<PaymentConfigPublic> {
  const db = await growthDatabase();
  return publicConfig(await readConfigRow(db));
}

async function countPromoSlotsUsed(executor: SqlExecutor): Promise<number> {
  const res = await executor.execute({
    sql: `SELECT COUNT(DISTINCT ps.store_id) AS n
          FROM payment_submissions ps
          LEFT JOIN stores s ON s.id = ps.store_id
          WHERE ps.promo_code <> '' AND ps.status IN ('pending','approved') AND COALESCE(s.is_demo,0)=0`,
    args: [],
  });
  return Number(res.rows[0]?.n ?? 0);
}

async function eligibleForFirstPaymentPromo(executor: SqlExecutor, storeId: string): Promise<boolean> {
  const res = await executor.execute({
    sql: `SELECT
            COALESCE((SELECT is_demo FROM stores WHERE id=? LIMIT 1), 0) AS is_demo,
            CASE WHEN EXISTS (SELECT 1 FROM payment_submissions WHERE store_id=? AND status='approved')
              OR EXISTS (SELECT 1 FROM access_grants WHERE store_id=? AND kind='payment')
              THEN 1 ELSE 0 END AS paid`,
    args: [storeId, storeId, storeId],
  });
  const row = res.rows[0];
  if (!row) return true;
  return Number(row.is_demo) !== 1 && Number(row.paid) !== 1;
}

async function resolvePromoState(executor: SqlExecutor, config: ConfigRow, storeId?: string): Promise<PaymentPromoState> {
  const used = await countPromoSlotsUsed(executor);
  const eligible = storeId ? await eligibleForFirstPaymentPromo(executor, storeId) : true;
  return buildPaymentPromoState({ basePrice: config.price, used, eligible });
}

export async function getPublicPaymentPromoState(): Promise<PaymentPromoState> {
  try {
    const db = await growthDatabase();
    const config = await readConfigRow(db);
    return await resolvePromoState(db, config);
  } catch {
    return buildPaymentPromoState({ basePrice: DEFAULT_PAYMENT_CONFIG.price, used: FIRST_PAYMENT_PROMO.quota, eligible: false });
  }
}

export async function getQrisImage(): Promise<{ bytes: Uint8Array; mime: string }> {
  const db = await growthDatabase();
  const row = await readConfigRow(db);
  if (row.qris_data?.length) return { bytes: row.qris_data, mime: row.qris_mime || "image/jpeg" };
  try {
    const bytes = await readFile(path.join(process.cwd(), "public", PAYMENT_QRIS_DEFAULT_PATH.replace(/^\//, "")));
    return { bytes, mime: "image/jpeg" };
  } catch {
    throw new ApiError(404, "Gambar QRIS belum tersedia.");
  }
}

export function normalizeWaNumber(raw: unknown): string {
  let digits = String(raw ?? "").replace(/\D+/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  if (!/^\d{8,15}$/.test(digits)) throw new ApiError(400, "Nomor WhatsApp admin harus 8 sampai 15 digit (contoh 6285745406075).");
  return digits;
}

function normalizeFeatures(raw: unknown): string {
  const items = Array.isArray(raw) ? raw.map((item) => String(item)) : String(raw ?? "").split("\n");
  const cleaned = items.map((item) => item.trim()).filter(Boolean);
  if (!cleaned.length) throw new ApiError(400, "Isi paket wajib diisi minimal 1 poin.");
  if (cleaned.length > 8) throw new ApiError(400, "Isi paket maksimal 8 poin.");
  if (cleaned.some((item) => item.length > 120)) throw new ApiError(400, "Setiap poin isi paket maksimal 120 karakter.");
  return cleaned.join("\n");
}

export async function updatePaymentConfig(raw: unknown, actor: string): Promise<PaymentConfigPublic> {
  const body = object(raw);
  fields(body, ["name", "price", "days", "features", "waNumber"]);
  const name = String(body.name ?? "").trim();
  if (name.length < 2 || name.length > 60) throw new ApiError(400, "Nama paket harus 2 sampai 60 karakter.");
  const price = Number(body.price);
  if (!Number.isInteger(price) || price < 1000 || price > 100_000_000) throw new ApiError(400, "Harga paket harus Rp1.000 sampai Rp100.000.000.");
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ApiError(400, "Lama akses paket harus 1 sampai 365 hari.");
  const features = normalizeFeatures(body.features);
  const waNumber = normalizeWaNumber(body.waNumber);
  const now = new Date().toISOString();
  const db = await growthDatabase();
  await db.execute({
    sql: `INSERT INTO payment_config(id,name,price,days,features,wa_number,qris_mime,qris_data,qris_updated_at,updated_at,updated_by)
          VALUES ('paket_1',?,?,?,?,?,'',NULL,'',?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, price=excluded.price, days=excluded.days,
            features=excluded.features, wa_number=excluded.wa_number, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
    args: [name, price, days, features, waNumber, now, actor.slice(0, 80)],
  });
  return getPublicPaymentConfig();
}

export async function updateQrisImage(input: Uint8Array, actor: string): Promise<PaymentConfigPublic> {
  const image = await sanitizeImage(input);
  const now = new Date().toISOString();
  const db = await growthDatabase();
  await db.execute({
    sql: `UPDATE payment_config SET qris_mime=?, qris_data=?, qris_updated_at=?, updated_at=?, updated_by=? WHERE id='paket_1'`,
    args: [image.mime, image.bytes as unknown as ArrayBuffer, now, now, actor.slice(0, 80)],
  });
  return getPublicPaymentConfig();
}

export function paymentRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

/** Exact WhatsApp message requested by the owner; values come from the submission/account snapshot. */
export function buildAdminWhatsAppMessage(input: { packageName: string; amount: number; storeName: string; email: string; code: string }): string {
  return `Halo admin sebut.id, saya sudah melakukan pembayaran ${input.packageName} sebesar ${paymentRupiah(input.amount)}. Nama usaha: ${input.storeName}. Email akun: ${input.email}. Kode pembayaran: ${input.code}. Mohon dicek dan diaktifkan ya. Terima kasih.`;
}

export function buildWhatsAppUrl(waNumber: string, message: string): string {
  const digits = String(waNumber).replace(/\D+/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function parsePaidAt(raw: FormDataEntryValue | null): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    const ms = Date.parse(`${value}:00+07:00`);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) {
    const ms = Date.parse(`${value}+07:00`);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new ApiError(400, "Waktu bayar tidak valid.");
  if (ms > Date.now() + 24 * 3600_000) throw new ApiError(400, "Waktu bayar tidak boleh jauh di masa depan.");
  return new Date(ms).toISOString();
}

function paymentCode(): string {
  return `SB-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function rowToUser(row: Row, config: ConfigRow, profile: { storeName: string; email: string }): PaymentSubmissionUser {
  const id = String(row.id);
  const code = String(row.code);
  const packageName = String(row.package_name);
  const amount = Number(row.amount);
  const message = buildAdminWhatsAppMessage({ packageName, amount, storeName: profile.storeName, email: profile.email, code });
  return {
    id, code, packageName, amount, days: Number(row.days), status: String(row.status) as PaymentStatus,
    senderName: String(row.sender_name ?? ""), paidAt: String(row.paid_at ?? ""),
    createdAt: String(row.created_at), reviewedAt: String(row.reviewed_at ?? ""),
    rejectReason: String(row.reject_reason ?? ""),
    proofUrl: `/api/v1/payments/${encodeURIComponent(id)}/proof`,
    proofSize: Number(row.proof_size ?? 0),
    whatsappUrl: buildWhatsAppUrl(config.wa_number, message),
    grantEndsAt: String(row.grant_ends_at ?? ""),
  };
}

const SUBMISSION_COLUMNS = `ps.id, ps.code, ps.store_id, ps.user_id, ps.package_name, ps.amount, ps.days, ps.status,
  ps.sender_name, ps.paid_at, ps.proof_mime, ps.proof_size, ps.proof_sha256, ps.created_at, ps.reviewed_at,
  ps.reviewed_by, ps.reject_reason, ps.grant_id, ps.updated_at, g.ends_at AS grant_ends_at`;

async function accountProfile(ctx: StoreContext): Promise<{ storeName: string; email: string }> {
  const db = await growthDatabase();
  const user = ctx.userId
    ? (await db.execute({ sql: "SELECT email FROM users WHERE id=?", args: [ctx.userId] })).rows[0]
    : undefined;
  const profileRow = (await db.execute({ sql: "SELECT value FROM store_profiles WHERE store_id=?", args: [ctx.storeId] })).rows[0];
  let name = "";
  try {
    const parsed = profileRow?.value ? JSON.parse(String(profileRow.value)) as { name?: string } : {};
    name = String(parsed.name ?? "").trim();
  } catch {}
  if (!name) {
    const store = (await db.execute({ sql: "SELECT name FROM stores WHERE id=?", args: [ctx.storeId] })).rows[0];
    name = String(store?.name ?? "").trim();
  }
  return { storeName: name || "Warung saya", email: String(user?.email ?? "") };
}

export async function getUserPayments(ctx: StoreContext) {
  const db = await growthDatabase();
  const config = await readConfigRow(db);
  const profile = await accountProfile(ctx);
  const res = await db.execute({
    sql: `SELECT ${SUBMISSION_COLUMNS}
          FROM payment_submissions ps LEFT JOIN access_grants g ON g.id = ps.grant_id
          WHERE ps.store_id = ? ORDER BY ps.created_at DESC, ps.id DESC LIMIT 30`,
    args: [ctx.storeId],
  });
  const history = res.rows.map((raw) => rowToUser(raw as unknown as Row, config, profile));
  const pending = history.find((item) => item.status === "pending") ?? null;
  const promo = await resolvePromoState(db, config, ctx.storeId);
  return {
    paymentsOpen: await isPaymentAdminReady(),
    config: publicConfig(config),
    promo,
    account: { storeName: profile.storeName, email: profile.email },
    latest: history[0] ?? null,
    pending,
    history,
  };
}

export async function submitPayment(ctx: StoreContext, request: Request): Promise<PaymentSubmissionUser> {
  // No payment submissions while no admin can sign in to review and activate them.
  if (!(await isPaymentAdminReady())) {
    throw new ApiError(503, `${PAYMENTS_SOON_MESSAGE}. Admin belum dapat masuk untuk memeriksa pembayaran.`);
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_PROOF_BYTES + 1_500_000) {
    throw new ApiError(413, "Ukuran bukti bayar maksimal 5 MB.");
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "Form unggah bukti bayar tidak valid.");
  }
  const senderName = String(form.get("senderName") ?? "").trim();
  if (senderName.length < 2 || senderName.length > 80) throw new ApiError(400, "Nama pengirim wajib diisi (2 sampai 80 karakter).");
  const paidAt = parsePaidAt(form.get("paidAt"));
  const proof = form.get("proof");
  if (!proof || typeof proof === "string") throw new ApiError(400, "Pilih foto bukti bayar terlebih dahulu.");
  const file = proof as File;
  if (!file.size) throw new ApiError(400, "Pilih foto bukti bayar terlebih dahulu.");
  if (file.size > MAX_PROOF_BYTES) throw new ApiError(413, "Ukuran bukti bayar maksimal 5 MB.");
  const input = new Uint8Array(await file.arrayBuffer());
  const image = await sanitizeImage(input);
  const proofSha = await sha256Hex(image.bytes);

  return serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const pending = await tx.execute({
        sql: "SELECT id FROM payment_submissions WHERE store_id=? AND status='pending' LIMIT 1",
        args: [ctx.storeId],
      });
      if (pending.rows.length) throw new ApiError(409, "Masih ada pembayaran yang menunggu dicek. Tunggu hasil dari admin sebelum mengirim bukti baru.");
      const sinceIso = new Date(now - PAYMENT_UPLOAD_WINDOW_MS).toISOString();
      const recent = await tx.execute({
        sql: "SELECT created_at FROM payment_submissions WHERE store_id=? AND created_at > ? ORDER BY created_at ASC",
        args: [ctx.storeId, sinceIso],
      });
      if (recent.rows.length >= PAYMENT_UPLOAD_LIMIT) {
        const oldest = Date.parse(String(recent.rows[0].created_at));
        const retry = Number.isFinite(oldest) ? Math.max(1, Math.ceil((oldest + PAYMENT_UPLOAD_WINDOW_MS - now) / 1000)) : 3600;
        throw new ApiError(429, `Batas unggahan bukti bayar (${PAYMENT_UPLOAD_LIMIT} kali per 24 jam) sudah habis. Coba lagi nanti.`, String(retry));
      }
      const config = await readConfigRow(tx);
      const promo = await resolvePromoState(tx, config, ctx.storeId);
      let code = paymentCode();
      for (let attempt = 0; attempt < 4; attempt++) {
        const exists = await tx.execute({ sql: "SELECT 1 FROM payment_submissions WHERE code=?", args: [code] });
        if (!exists.rows.length) break;
        code = paymentCode();
      }
      const id = newId("pay");
      await tx.execute({
        sql: `INSERT INTO payment_submissions(id,code,store_id,user_id,package_name,amount,days,status,sender_name,paid_at,
                proof_mime,proof_data,proof_size,proof_sha256,created_at,reviewed_at,reviewed_by,reject_reason,grant_id,updated_at,promo_code)
              VALUES (?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,'','','','',?,?)`,
        args: [
          id, code, ctx.storeId, ctx.userId, config.name, promo.price, Number(config.days), senderName, paidAt,
          image.mime, image.bytes as unknown as ArrayBuffer, image.bytes.length, proofSha, nowIso, nowIso,
          promo.active ? FIRST_PAYMENT_PROMO.code : "",
        ],
      });
      await tx.commit();
      const profile = await accountProfile(ctx);
      const row = (await db.execute({
        sql: `SELECT ${SUBMISSION_COLUMNS} FROM payment_submissions ps LEFT JOIN access_grants g ON g.id = ps.grant_id WHERE ps.id=?`,
        args: [id],
      })).rows[0] as unknown as Row;
      return rowToUser(row, config, profile);
    } catch (error) {
      try { await tx.rollback(); } catch {}
      const message = String((error as Error)?.message ?? "");
      if (/UNIQUE constraint failed/i.test(message)) {
        throw new ApiError(409, "Masih ada pembayaran yang menunggu dicek. Tunggu hasil dari admin sebelum mengirim bukti baru.");
      }
      throw error;
    } finally {
      tx.close();
    }
  });
}

export async function getOwnPaymentProof(ctx: StoreContext, id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const db = await growthDatabase();
  const row = (await db.execute({
    sql: "SELECT proof_mime, proof_data FROM payment_submissions WHERE id=? AND store_id=?",
    args: [id, ctx.storeId],
  })).rows[0];
  if (!row) throw new ApiError(404, "Bukti pembayaran tidak ditemukan.");
  const bytes = bytesFromDb(row.proof_data);
  if (!bytes.length) throw new ApiError(404, "Bukti pembayaran tidak ditemukan.");
  return { bytes, mime: String(row.proof_mime || "image/jpeg") };
}

export async function getAdminPaymentProof(id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const db = await growthDatabase();
  const row = (await db.execute({
    sql: "SELECT proof_mime, proof_data FROM payment_submissions WHERE id=?",
    args: [id],
  })).rows[0];
  if (!row) throw new ApiError(404, "Bukti pembayaran tidak ditemukan.");
  const bytes = bytesFromDb(row.proof_data);
  if (!bytes.length) throw new ApiError(404, "Bukti pembayaran tidak ditemukan.");
  return { bytes, mime: String(row.proof_mime || "image/jpeg") };
}

function rowToAdmin(raw: Row): PaymentSubmissionAdmin {
  let profileName = "";
  let phone = "";
  try {
    const parsed = raw.profile_value ? JSON.parse(String(raw.profile_value)) as { name?: string; whatsappNumber?: string } : {};
    profileName = String(parsed.name ?? "").trim();
    phone = String(parsed.whatsappNumber ?? "");
  } catch {}
  const phoneValue = phone;
  const id = String(raw.id);
  return {
    id, code: String(raw.code), storeId: String(raw.store_id), userId: String(raw.user_id),
    userName: String(raw.user_name || "Tanpa nama"),
    email: String(raw.user_email ?? ""),
    phoneMasked: maskPhone(phoneValue),
    storeName: profileName || String(raw.store_name || "Warung tanpa nama"),
    isDemo: Number(raw.is_demo) === 1,
    packageName: String(raw.package_name), amount: Number(raw.amount), days: Number(raw.days),
    status: String(raw.status) as PaymentStatus, senderName: String(raw.sender_name ?? ""),
    paidAt: String(raw.paid_at ?? ""), createdAt: String(raw.created_at),
    reviewedAt: String(raw.reviewed_at ?? ""), reviewedBy: String(raw.reviewed_by ?? ""),
    rejectReason: String(raw.reject_reason ?? ""),
    proofUrl: `/api/admin/payments/${encodeURIComponent(id)}/proof`,
    proofSize: Number(raw.proof_size ?? 0),
    proofSha256: String(raw.proof_sha256 ?? ""),
    grantId: String(raw.grant_id ?? ""),
    adminProofUrl: `/api/admin/payments/${encodeURIComponent(id)}/proof`,
    grantEndsAt: String(raw.grant_ends_at ?? ""),
  };
}

const ADMIN_SUBMISSION_SELECT = `SELECT ${SUBMISSION_COLUMNS},
  u.name AS user_name, u.email AS user_email, s.name AS store_name, COALESCE(s.is_demo,0) AS is_demo, p.value AS profile_value
  FROM payment_submissions ps
  LEFT JOIN access_grants g ON g.id = ps.grant_id
  LEFT JOIN users u ON u.id = ps.user_id
  LEFT JOIN stores s ON s.id = ps.store_id
  LEFT JOIN store_profiles p ON p.store_id = ps.store_id`;

async function adminPaymentsDb() {
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  return db;
}

export async function listAdminPayments(): Promise<{ items: PaymentSubmissionAdmin[]; summary: PaymentSummary; config: PaymentConfigPublic }> {
  const db = await adminPaymentsDb();
  const config = await readConfigRow(db);
  const res = await db.execute({
    sql: `${ADMIN_SUBMISSION_SELECT}
          ORDER BY CASE ps.status WHEN 'pending' THEN 0 ELSE 1 END, ps.created_at DESC, ps.id DESC LIMIT 200`,
    args: [],
  });
  const items = res.rows.map((row) => rowToAdmin(row as unknown as Row));
  const summaryRes = await db.execute({
    sql: `SELECT
            COALESCE(SUM(CASE WHEN ps.status='approved' THEN ps.amount ELSE 0 END),0) AS approved_amount,
            COALESCE(SUM(CASE WHEN ps.status='approved' THEN 1 ELSE 0 END),0) AS approved_count,
            COALESCE(SUM(CASE WHEN ps.status='pending' THEN 1 ELSE 0 END),0) AS pending_count,
            COALESCE(SUM(CASE WHEN ps.status='rejected' THEN 1 ELSE 0 END),0) AS rejected_count,
            COUNT(*) AS total_count
          FROM payment_submissions ps
          LEFT JOIN stores s ON s.id = ps.store_id
          WHERE COALESCE(s.is_demo,0)=0`,
    args: [],
  });
  const s = summaryRes.rows[0] ?? {};
  const summary: PaymentSummary = {
    approvedAmount: Number(s.approved_amount ?? 0), approvedCount: Number(s.approved_count ?? 0),
    pendingCount: Number(s.pending_count ?? 0), rejectedCount: Number(s.rejected_count ?? 0),
    totalCount: Number(s.total_count ?? 0),
  };
  return { items, summary, config: publicConfig(config) };
}

/** Real QRIS income summary excluding demo stores (never mixes with demo `payments` rows). */
export async function getPaymentSummaryReal(): Promise<PaymentSummary> {
  const db = await adminPaymentsDb();
  const res = await db.execute({
    sql: `SELECT
            COALESCE(SUM(CASE WHEN ps.status='approved' THEN ps.amount ELSE 0 END),0) AS approved_amount,
            COALESCE(SUM(CASE WHEN ps.status='approved' THEN 1 ELSE 0 END),0) AS approved_count,
            COALESCE(SUM(CASE WHEN ps.status='pending' THEN 1 ELSE 0 END),0) AS pending_count,
            COALESCE(SUM(CASE WHEN ps.status='rejected' THEN 1 ELSE 0 END),0) AS rejected_count,
            COUNT(*) AS total_count
          FROM payment_submissions ps
          LEFT JOIN stores s ON s.id = ps.store_id
          WHERE COALESCE(s.is_demo,0)=0`,
    args: [],
  });
  const s = res.rows[0] ?? {};
  return {
    approvedAmount: Number(s.approved_amount ?? 0), approvedCount: Number(s.approved_count ?? 0),
    pendingCount: Number(s.pending_count ?? 0), rejectedCount: Number(s.rejected_count ?? 0),
    totalCount: Number(s.total_count ?? 0),
  };
}

export async function pendingPaymentCount(): Promise<number> {
  const db = await growthDatabase();
  const res = await db.execute({ sql: "SELECT COUNT(*) AS n FROM payment_submissions WHERE status='pending'", args: [] });
  return Number(res.rows[0]?.n ?? 0);
}

export interface ApproveResult {
  payment: PaymentSubmissionAdmin;
  grant: GrantResult;
  access: AccessState;
  referralReward: { referralId: string; rewardDays: number } | null;
}

export async function approvePayment(id: string, actor: string, now = Date.now()): Promise<ApproveResult> {
  const cleanActor = actor.slice(0, 80);
  return serializeWrite(async () => {
    const db = await adminPaymentsDb();
    const tx = await db.transaction("write");
    try {
      const existing = (await tx.execute({ sql: "SELECT * FROM payment_submissions WHERE id=?", args: [id] })).rows[0];
      if (!existing) throw new ApiError(404, "Pembayaran tidak ditemukan.");
      if (String(existing.status) !== "pending") {
        throw new ApiError(409, String(existing.status) === "approved" ? "Pembayaran ini sudah diaktifkan." : "Pembayaran ini sudah ditolak.");
      }
      const nowIso = new Date(now).toISOString();
      const updated = await tx.execute({
        sql: `UPDATE payment_submissions SET status='approved', reviewed_at=?, reviewed_by=?, updated_at=?
              WHERE id=? AND status='pending'`,
        args: [nowIso, cleanActor, nowIso, id],
      });
      if (Number(updated.rowsAffected) !== 1) {
        const current = (await tx.execute({ sql: "SELECT status FROM payment_submissions WHERE id=?", args: [id] })).rows[0];
        throw new ApiError(409, String(current?.status) === "approved" ? "Pembayaran ini sudah diaktifkan." : "Pembayaran ini sudah diproses.");
      }
      const grant = await applyGrant(tx, {
        storeId: String(existing.store_id), userId: String(existing.user_id), kind: "payment",
        days: Number(existing.days), sourceId: id, createdBy: cleanActor,
      }, now);
      await tx.execute({ sql: "UPDATE payment_submissions SET grant_id=? WHERE id=?", args: [grant.grantId, id] });
      const referralReward = await rewardReferralForFirstPurchaseInTx(tx, String(existing.store_id), id, now);
      await tx.commit();
      const row = (await db.execute({ sql: `${ADMIN_SUBMISSION_SELECT} WHERE ps.id = ?`, args: [id] })).rows[0];
      const access = await getAccessState({ storeId: String(existing.store_id), userId: String(existing.user_id) }, now);
      if (!row) throw new ApiError(404, "Pembayaran tidak ditemukan.");
      return { payment: rowToAdmin(row as unknown as Row), grant, access, referralReward };
    } catch (error) {
      try { await tx.rollback(); } catch {}
      const message = String((error as Error)?.message ?? "");
      if (/UNIQUE constraint failed/i.test(message)) throw new ApiError(409, "Pembayaran ini sudah diaktifkan.");
      throw error;
    } finally {
      tx.close();
    }
  });
}

export async function rejectPayment(id: string, rawReason: unknown, actor: string, now = Date.now()): Promise<PaymentSubmissionAdmin> {
  const reason = String(rawReason ?? "").trim();
  if (reason.length < 3) throw new ApiError(400, "Alasan penolakan wajib diisi (minimal 3 karakter).");
  if (reason.length > 300) throw new ApiError(400, "Alasan penolakan maksimal 300 karakter.");
  const cleanActor = actor.slice(0, 80);
  return serializeWrite(async () => {
    const db = await adminPaymentsDb();
    const tx = await db.transaction("write");
    try {
      const existing = (await tx.execute({ sql: "SELECT status FROM payment_submissions WHERE id=?", args: [id] })).rows[0];
      if (!existing) throw new ApiError(404, "Pembayaran tidak ditemukan.");
      if (String(existing.status) !== "pending") {
        throw new ApiError(409, String(existing.status) === "approved" ? "Pembayaran ini sudah diaktifkan." : "Pembayaran ini sudah ditolak.");
      }
      const nowIso = new Date(now).toISOString();
      const updated = await tx.execute({
        sql: `UPDATE payment_submissions SET status='rejected', reviewed_at=?, reviewed_by=?, reject_reason=?, updated_at=?
              WHERE id=? AND status='pending'`,
        args: [nowIso, cleanActor, reason, nowIso, id],
      });
      if (Number(updated.rowsAffected) !== 1) throw new ApiError(409, "Pembayaran ini sudah diproses.");
      await tx.commit();
      const row = (await db.execute({ sql: `${ADMIN_SUBMISSION_SELECT} WHERE ps.id = ?`, args: [id] })).rows[0];
      if (!row) throw new ApiError(404, "Pembayaran tidak ditemukan.");
      return rowToAdmin(row as unknown as Row);
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
}

export { DAY_MS };
