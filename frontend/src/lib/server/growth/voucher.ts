import "server-only";
import { ApiError, fields, object } from "../http";
import type { StoreContext } from "../tenancy";
import { serializeWrite } from "../write-queue";
import { growthDatabase } from "./db";
import { applyGrant, getAccessState, type AccessState, type GrantResult } from "./access";
import { DAY_MS, isValidCode, maskPhone, newId, normalizeBoundary, normalizeCode, remainingDays } from "./util";

export const VOUCHER_MAX_ATTEMPTS = 5;
export const VOUCHER_WINDOW_MS = 15 * 60_000;

export interface Voucher {
  id: string;
  code: string;
  days: number;
  active: boolean;
  maxUses: number | null;
  usedCount: number;
  validFrom: string;
  validUntil: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

type Row = Record<string, unknown>;
const toVoucher = (r: Row): Voucher => ({
  id: String(r.id), code: String(r.code_display), days: Number(r.days), active: Number(r.active) === 1,
  maxUses: r.max_uses === null || r.max_uses === undefined ? null : Number(r.max_uses),
  usedCount: Number(r.used_count), validFrom: String(r.valid_from ?? ""), validUntil: String(r.valid_until ?? ""),
  createdAt: String(r.created_at), updatedAt: String(r.updated_at), updatedBy: String(r.updated_by ?? ""),
});

export async function listVouchers(): Promise<Voucher[]> {
  const db = await growthDatabase();
  const res = await db.execute("SELECT * FROM vouchers ORDER BY created_at, id");
  return res.rows.map((row) => toVoucher(row as unknown as Row));
}

export async function getVoucherByCode(raw: unknown): Promise<Voucher | null> {
  const code = normalizeCode(raw);
  if (!code) return null;
  const db = await growthDatabase();
  const row = (await db.execute({ sql: "SELECT * FROM vouchers WHERE code_norm=?", args: [code] })).rows[0];
  return row ? toVoucher(row as unknown as Row) : null;
}

function voucherInput(raw: unknown) {
  const body = object(raw);
  fields(body, ["code", "days", "active", "maxUses", "validFrom", "validUntil"]);
  const code = normalizeCode(body.code);
  if (!isValidCode(code)) throw new ApiError(400, "Kode voucher harus 2 sampai 64 karakter huruf/angka/tanda hubung/garis bawah");
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ApiError(400, "Lama hari harus 1 sampai 365");
  const maxUses = body.maxUses === null || body.maxUses === undefined || body.maxUses === "" ? null : Number(body.maxUses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) throw new ApiError(400, "Batas pemakaian minimal 1 atau kosong");
  const validFrom = normalizeBoundary(body.validFrom, "start");
  const validUntil = normalizeBoundary(body.validUntil, "end");
  if (body.validFrom && !validFrom) throw new ApiError(400, "Tanggal mulai tidak valid");
  if (body.validUntil && !validUntil) throw new ApiError(400, "Tanggal habis tidak valid");
  if (validFrom && validUntil && validFrom > validUntil) throw new ApiError(400, "Tanggal habis harus setelah tanggal mulai");
  const active = body.active === undefined ? true : body.active === true || body.active === 1 || body.active === "1";
  return { code, days, active, maxUses, validFrom, validUntil };
}

export async function createVoucher(raw: unknown, actor: string): Promise<Voucher> {
  const input = voucherInput(raw);
  const db = await growthDatabase();
  const id = newId("vch");
  const now = new Date().toISOString();
  try {
    await db.execute({
      sql: `INSERT INTO vouchers(id,code_norm,code_display,days,active,max_uses,used_count,valid_from,valid_until,created_at,updated_at,updated_by)
            VALUES (?,?,?,?,?,?,0,?,?,?,?,?)`,
      args: [id, input.code, input.code, input.days, input.active ? 1 : 0, input.maxUses, input.validFrom, input.validUntil, now, now, actor.slice(0, 80)],
    });
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String((error as Error)?.message))) throw new ApiError(409, "Kode voucher sudah ada");
    throw error;
  }
  return toVoucher((await db.execute({ sql: "SELECT * FROM vouchers WHERE id=?", args: [id] })).rows[0] as unknown as Row);
}

export async function updateVoucher(id: string, raw: unknown, actor: string): Promise<Voucher> {
  const patch = object(raw);
  fields(patch, ["code", "days", "active", "maxUses", "validFrom", "validUntil"]);
  const db = await growthDatabase();
  const existingRow = (await db.execute({ sql: "SELECT * FROM vouchers WHERE id=?", args: [id] })).rows[0];
  if (!existingRow) throw new ApiError(404, "Voucher tidak ditemukan");
  const existing = toVoucher(existingRow as unknown as Row);
  const merged: Record<string, unknown> = {
    code: patch.code !== undefined ? patch.code : existing.code,
    days: patch.days !== undefined ? patch.days : existing.days,
    active: patch.active !== undefined ? patch.active : existing.active,
    maxUses: patch.maxUses !== undefined ? patch.maxUses : existing.maxUses,
    validFrom: patch.validFrom !== undefined ? patch.validFrom : existing.validFrom,
    validUntil: patch.validUntil !== undefined ? patch.validUntil : existing.validUntil,
  };
  const input = voucherInput(merged);
  const now = new Date().toISOString();
  try {
    const res = await db.execute({
      sql: `UPDATE vouchers SET code_norm=?, code_display=?, days=?, active=?, max_uses=?, valid_from=?, valid_until=?, updated_at=?, updated_by=?
            WHERE id=? RETURNING *`,
      args: [input.code, input.code, input.days, input.active ? 1 : 0, input.maxUses, input.validFrom, input.validUntil, now, actor.slice(0, 80), id],
    });
    if (!res.rows.length) throw new ApiError(404, "Voucher tidak ditemukan");
    return toVoucher(res.rows[0] as unknown as Row);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (/UNIQUE constraint failed/i.test(String((error as Error)?.message))) throw new ApiError(409, "Kode voucher sudah ada");
    throw error;
  }
}

export interface RedeemResult {
  message: string;
  voucher: { id: string; code: string; days: number };
  grant: GrantResult;
  access: AccessState;
}

export async function redeemVoucher(ctx: StoreContext, rawCode: unknown): Promise<RedeemResult> {
  const normalized = normalizeCode(rawCode);
  return serializeWrite(async () => {
    const db = await growthDatabase();
    const now = Date.now();
    // Attempt counter is committed separately so failed redemptions still count toward the limit.
    const attemptTx = await db.transaction("write");
    let limited: ApiError | null = null;
    try {
      const attempt = (await attemptTx.execute({ sql: "SELECT window_start,count FROM voucher_attempts WHERE store_id=?", args: [ctx.storeId] })).rows[0];
      let windowStart = now;
      let count = 0;
      if (attempt && now - Number(attempt.window_start) < VOUCHER_WINDOW_MS) {
        windowStart = Number(attempt.window_start);
        count = Number(attempt.count);
      }
      if (count >= VOUCHER_MAX_ATTEMPTS) {
        const retry = Math.max(1, Math.ceil((VOUCHER_WINDOW_MS - (now - windowStart)) / 1000));
        limited = new ApiError(429, "Terlalu banyak percobaan kode. Coba lagi beberapa menit lagi.", String(retry));
      } else {
        count += 1;
        await attemptTx.execute({
          sql: `INSERT INTO voucher_attempts(store_id,window_start,count) VALUES (?,?,?)
                ON CONFLICT(store_id) DO UPDATE SET window_start=excluded.window_start, count=excluded.count`,
          args: [ctx.storeId, windowStart, count],
        });
      }
      await attemptTx.commit();
    } catch (error) {
      try { await attemptTx.rollback(); } catch {}
      throw error;
    } finally {
      attemptTx.close();
    }
    if (limited) throw limited;

    const tx = await db.transaction("write");
    try {
      if (!normalized) throw new ApiError(400, "Kode voucher wajib diisi.");
      if (!isValidCode(normalized)) throw new ApiError(400, "Kode voucher tidak valid.");
      const voucherRow = (await tx.execute({ sql: "SELECT * FROM vouchers WHERE code_norm=?", args: [normalized] })).rows[0];
      if (!voucherRow) throw new ApiError(404, "Kode voucher tidak ditemukan.");
      const voucher = toVoucher(voucherRow as unknown as Row);
      if (!voucher.active) throw new ApiError(400, "Kode voucher sudah tidak aktif.");
      if (voucher.validFrom && now < Date.parse(voucher.validFrom)) throw new ApiError(400, "Kode voucher belum berlaku.");
      if (voucher.validUntil && now > Date.parse(voucher.validUntil)) throw new ApiError(400, "Kode voucher sudah kedaluwarsa.");
      if (voucher.maxUses !== null && voucher.usedCount >= voucher.maxUses) throw new ApiError(400, "Kuota pemakaian kode voucher sudah habis.");

      const already = await tx.execute({
        sql: "SELECT id FROM voucher_redemptions WHERE store_id=? OR user_id=? LIMIT 1",
        args: [ctx.storeId, ctx.userId],
      });
      if (already.rows.length) throw new ApiError(409, "Kode voucher sudah pernah dipakai akun atau toko ini.");

      const grant = await applyGrant(tx, {
        storeId: ctx.storeId, userId: ctx.userId, kind: "voucher", days: voucher.days,
        sourceId: voucher.id, createdBy: `voucher:${voucher.code}`,
      }, now);
      const redemptionId = newId("rdm");
      await tx.execute({
        sql: "INSERT INTO voucher_redemptions(id,voucher_id,code_norm,store_id,user_id,days,redeemed_at,grant_id) VALUES (?,?,?,?,?,?,?,?)",
        args: [redemptionId, voucher.id, voucher.code, ctx.storeId, ctx.userId, voucher.days, new Date(now).toISOString(), grant.grantId],
      });
      await tx.execute({ sql: "UPDATE vouchers SET used_count=used_count+1, updated_at=? WHERE id=?", args: [new Date(now).toISOString(), voucher.id] });
      await tx.execute({ sql: "DELETE FROM voucher_attempts WHERE store_id=?", args: [ctx.storeId] });
      await tx.commit();
      const access = await getAccessState(ctx, now);
      return {
        message: `Kode berhasil dipakai. Akses gratis ${voucher.days} hari dimulai sekarang.`,
        voucher: { id: voucher.id, code: voucher.code, days: voucher.days },
        grant,
        access,
      };
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
}

export interface RedemptionRow {
  id: string;
  voucherId: string;
  code: string;
  storeId: string;
  storeName: string;
  email: string;
  phoneMasked: string;
  redeemedAt: string;
  startsAt: string;
  endsAt: string;
  remainingDays: number;
  status: "active" | "expired" | "cancelled" | "revoked";
  cancelReason: string;
}

export async function listVoucherRedemptions(voucherId?: string): Promise<RedemptionRow[]> {
  const db = await growthDatabase();
  const now = Date.now();
  const res = await db.execute({
    sql: `SELECT r.id, r.voucher_id, COALESCE(v.code_display, r.code_norm) AS code, r.store_id, r.user_id,
            r.redeemed_at, r.grant_id, g.starts_at, g.ends_at, g.status AS grant_status, g.cancel_reason,
            s.name AS store_name, u.email, p.value AS profile_value, sa.revoked_at, sa.revoke_reason
          FROM voucher_redemptions r
          LEFT JOIN vouchers v ON v.id = r.voucher_id
          LEFT JOIN access_grants g ON g.id = r.grant_id
          LEFT JOIN stores s ON s.id = r.store_id
          LEFT JOIN users u ON u.id = r.user_id
          LEFT JOIN store_profiles p ON p.store_id = r.store_id
          LEFT JOIN store_access sa ON sa.store_id = r.store_id
          ${voucherId ? "WHERE r.voucher_id = ?" : ""}
          ORDER BY r.redeemed_at DESC`,
    args: voucherId ? [voucherId] : [],
  });
  return res.rows.map((raw) => {
    const row = raw as unknown as Row;
    const profile = row.profile_value ? JSON.parse(String(row.profile_value)) as { name?: string; whatsappNumber?: string } : {};
    const endsAt = row.ends_at ? String(row.ends_at) : String(row.redeemed_at);
    const endsMs = Date.parse(endsAt);
    const cancelled = String(row.grant_status ?? "") === "cancelled";
    const revoked = Boolean(row.revoked_at);
    const active = !cancelled && !revoked && Number.isFinite(endsMs) && endsMs > now;
    const status: RedemptionRow["status"] = cancelled ? "cancelled" : revoked ? "revoked" : active ? "active" : "expired";
    return {
      id: String(row.id), voucherId: String(row.voucher_id), code: String(row.code),
      storeId: String(row.store_id),
      storeName: profile.name || String(row.store_name || "Warung tanpa nama"),
      email: String(row.email ?? ""),
      phoneMasked: maskPhone(profile.whatsappNumber ?? ""),
      redeemedAt: String(row.redeemed_at),
      startsAt: row.starts_at ? String(row.starts_at) : String(row.redeemed_at),
      endsAt,
      remainingDays: active ? remainingDays(endsAt, now) : 0,
      status,
      cancelReason: String(row.cancel_reason || row.revoke_reason || ""),
    };
  });
}

export { DAY_MS };

/**
 * Trial duration comes from voucher data (never a hardcoded number in UI copy).
 * Prefers the seeded trial voucher; falls back to the oldest active unlimited voucher.
 */
export async function getTrialVoucherDays(): Promise<number | null> {
  try {
    const db = await growthDatabase();
    const preferred = (await db.execute({
      sql: "SELECT days FROM vouchers WHERE id='v_sebut7hari' AND active=1 LIMIT 1",
      args: [],
    })).rows[0];
    const row = preferred ?? (await db.execute({
      sql: "SELECT days FROM vouchers WHERE active=1 AND max_uses IS NULL ORDER BY created_at LIMIT 1",
      args: [],
    })).rows[0];
    const days = Number(row?.days);
    return Number.isInteger(days) && days > 0 ? days : null;
  } catch {
    return null;
  }
}

export interface TrialVoucherOffer {
  code: string;
  days: number;
}

/** One-tap trial suggestion for accounts that have never redeemed any voucher. */
export async function getTrialVoucherOffer(ctx: StoreContext): Promise<TrialVoucherOffer | null> {
  try {
    const db = await growthDatabase();
    const now = Date.now();
    const row = (await db.execute({ sql: "SELECT * FROM vouchers WHERE code_norm='SEBUT7HARI' LIMIT 1", args: [] })).rows[0];
    if (!row) return null;
    const voucher = toVoucher(row as unknown as Row);
    if (!voucher.active) return null;
    if (voucher.validFrom && now < Date.parse(voucher.validFrom)) return null;
    if (voucher.validUntil && now > Date.parse(voucher.validUntil)) return null;
    if (voucher.maxUses !== null && voucher.usedCount >= voucher.maxUses) return null;
    const already = await db.execute({
      sql: "SELECT id FROM voucher_redemptions WHERE store_id=? OR user_id=? LIMIT 1",
      args: [ctx.storeId, ctx.userId],
    });
    if (already.rows.length) return null;
    return { code: voucher.code, days: voucher.days };
  } catch {
    return null;
  }
}
