import "server-only";
import { ApiError } from "../http";
import type { StoreContext } from "../tenancy";
import { serializeWrite } from "../write-queue";
import { growthDatabase, type SqlExecutor } from "./db";
import { DAY_MS, newId } from "./util";

export const ACCESS_ENFORCEMENT_ENV = "ACCESS_ENFORCEMENT_ENABLED";
export type GrantKind = "voucher" | "referral_invite" | "referral_reward" | "admin_extend" | "payment";

/** Access gating is always on for real accounts; env cannot disable it. */
export function isEnforcementEnabled(): boolean {
  return true;
}

export interface AccessState {
  active: boolean;
  status: "exempt" | "active" | "expired" | "none";
  source: "legacy" | GrantKind | "";
  endsAt: string | null;
  remainingDays: number | null;
  remainingMs: number | null;
  revokedAt: string | null;
  revokeReason: string;
  enforcementEnabled: boolean;
}

export async function getAccessState(ctx: Pick<StoreContext, "storeId" | "userId">, now = Date.now()): Promise<AccessState> {
  const enforcementEnabled = isEnforcementEnabled();
  if (!ctx.userId) {
    // Auth-disabled local fallback/tests only; real Google accounts always have a userId.
    return { active: true, status: "exempt", source: "legacy", endsAt: null, remainingDays: null, remainingMs: null, revokedAt: null, revokeReason: "", enforcementEnabled };
  }
  const db = await growthDatabase();
  // One round trip covers exemption, store_access, and the active grant kind.
  const row = (await db.execute({
    sql: `SELECT e.user_id AS exempt, sa.expires_at, sa.revoked_at, sa.revoke_reason,
            (SELECT g.kind FROM access_grants g WHERE g.store_id=? AND g.status='active' ORDER BY g.created_at DESC LIMIT 1) AS grant_kind
          FROM (SELECT ? AS user_id) u
          LEFT JOIN access_exempt e ON e.user_id = u.user_id
          LEFT JOIN store_access sa ON sa.store_id = ?
          LIMIT 1`,
    args: [ctx.storeId, ctx.userId, ctx.storeId],
  })).rows[0];
  if (row?.exempt) {
    return { active: true, status: "exempt", source: "legacy", endsAt: null, remainingDays: null, remainingMs: null, revokedAt: null, revokeReason: "", enforcementEnabled };
  }
  const endsMs = row?.expires_at ? Date.parse(String(row.expires_at)) : NaN;
  const active = Number.isFinite(endsMs) && endsMs > now;
  const grant = active ? { kind: row?.grant_kind } : undefined;
  return {
    active,
    status: active ? "active" : Number.isFinite(endsMs) ? "expired" : "none",
    source: active ? (String(grant?.kind ?? "") as GrantKind) : "",
    endsAt: Number.isFinite(endsMs) ? new Date(endsMs).toISOString() : null,
    remainingDays: active ? Math.ceil((endsMs - now) / DAY_MS) : 0,
    remainingMs: active ? endsMs - now : 0,
    revokedAt: row?.revoked_at ? String(row.revoked_at) : null,
    revokeReason: String(row?.revoke_reason ?? ""),
    enforcementEnabled,
  };
}

export interface GrantInput {
  storeId: string;
  userId: string;
  kind: GrantKind;
  days: number;
  sourceId?: string;
  createdBy?: string;
}

export interface GrantResult {
  grantId: string;
  days: number;
  startsAt: string;
  endsAt: string;
}

/** Extends the current active access (or starts now), summing days. Must run inside write transaction. */
export async function applyGrant(tx: SqlExecutor, input: GrantInput, now = Date.now()): Promise<GrantResult> {
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new ApiError(400, "Jumlah hari tidak valid");
  const current = (await tx.execute({ sql: "SELECT expires_at FROM store_access WHERE store_id=?", args: [input.storeId] })).rows[0];
  const currentEnd = current?.expires_at ? Date.parse(String(current.expires_at)) : NaN;
  const base = Math.max(now, Number.isFinite(currentEnd) ? currentEnd : now);
  const end = base + days * DAY_MS;
  const nowIso = new Date(now).toISOString();
  const startsAt = new Date(base).toISOString();
  const endsAt = new Date(end).toISOString();
  await tx.execute({
    sql: `INSERT INTO store_access(store_id,user_id,expires_at,revoked_at,revoke_reason,updated_at) VALUES (?,?,?,'','',?)
          ON CONFLICT(store_id) DO UPDATE SET user_id=excluded.user_id, expires_at=excluded.expires_at,
            revoked_at='', revoke_reason='', updated_at=excluded.updated_at`,
    args: [input.storeId, input.userId, endsAt, nowIso],
  });
  const grantId = newId("grt");
  await tx.execute({
    sql: `INSERT INTO access_grants(id,store_id,user_id,kind,source_id,days,starts_at,ends_at,status,created_at,created_by)
          VALUES (?,?,?,?,?,?,?,?,'active',?,?)`,
    args: [grantId, input.storeId, input.userId, input.kind, input.sourceId ?? "", days, startsAt, endsAt, nowIso, input.createdBy ?? ""],
  });
  return { grantId, days, startsAt, endsAt };
}

export async function grantAccess(input: GrantInput, now = Date.now()): Promise<GrantResult> {
  return serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const result = await applyGrant(tx, input, now);
      await tx.commit();
      return result;
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
}

export interface GrantRow {
  id: string;
  storeId: string;
  userId: string;
  kind: string;
  sourceId: string;
  days: number;
  startsAt: string;
  endsAt: string;
  status: string;
  cancelReason: string;
}

export async function cancelGrantInTx(tx: SqlExecutor, grantId: string, actor: string, reason: string, now = Date.now()): Promise<GrantRow | null> {
  const row = (await tx.execute({ sql: "SELECT * FROM access_grants WHERE id=?", args: [grantId] })).rows[0];
  if (!row) return null;
  const grant: GrantRow = {
    id: String(row.id), storeId: String(row.store_id), userId: String(row.user_id), kind: String(row.kind),
    sourceId: String(row.source_id ?? ""), days: Number(row.days), startsAt: String(row.starts_at), endsAt: String(row.ends_at),
    status: String(row.status), cancelReason: String(row.cancel_reason ?? ""),
  };
  if (grant.status === "cancelled") return grant;
  const nowIso = new Date(now).toISOString();
  const current = (await tx.execute({ sql: "SELECT expires_at FROM store_access WHERE store_id=?", args: [grant.storeId] })).rows[0];
  const currentEnd = current?.expires_at ? Date.parse(String(current.expires_at)) : NaN;
  const baseEnd = Number.isFinite(currentEnd) ? currentEnd : now;
  const reduced = Math.max(now, baseEnd - grant.days * DAY_MS);
  await tx.execute({
    sql: "UPDATE store_access SET expires_at=?, updated_at=? WHERE store_id=?",
    args: [new Date(reduced).toISOString(), nowIso, grant.storeId],
  });
  await tx.execute({
    sql: "UPDATE access_grants SET status='cancelled', cancelled_at=?, cancelled_by=?, cancel_reason=? WHERE id=?",
    args: [nowIso, actor.slice(0, 80), reason.slice(0, 300), grantId],
  });
  return { ...grant, status: "cancelled", cancelReason: reason };
}

export async function cancelGrant(grantId: string, actor: string, reason: string, now = Date.now()): Promise<GrantRow | null> {
  return serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const result = await cancelGrantInTx(tx, grantId, actor, reason, now);
      await tx.commit();
      return result;
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
}

export async function revokeAccess(ctx: StoreContext, actor: string, reason: string, now = Date.now()): Promise<AccessState> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) throw new ApiError(400, "Alasan pencabutan wajib diisi (minimal 3 karakter)");
  await serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const nowIso = new Date(now).toISOString();
      await tx.execute({
        sql: `INSERT INTO store_access(store_id,user_id,expires_at,revoked_at,revoke_reason,updated_at) VALUES (?,?,?,?,?,?)
              ON CONFLICT(store_id) DO UPDATE SET user_id=excluded.user_id, expires_at=excluded.expires_at,
                revoked_at=excluded.revoked_at, revoke_reason=excluded.revoke_reason, updated_at=excluded.updated_at`,
        args: [ctx.storeId, ctx.userId, nowIso, nowIso, cleanReason.slice(0, 300), nowIso],
      });
      await tx.execute({
        sql: "UPDATE access_grants SET status='cancelled', cancelled_at=?, cancelled_by=?, cancel_reason=? WHERE store_id=? AND status='active'",
        args: [nowIso, actor.slice(0, 80), `dicabut admin: ${cleanReason}`.slice(0, 300), ctx.storeId],
      });
      if (ctx.userId) await tx.execute({ sql: "DELETE FROM access_exempt WHERE user_id=?", args: [ctx.userId] });
      await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
  return getAccessState(ctx, now);
}

/**
 * Server-side gate for feature APIs. Always enforced (no env switch):
 * - none: no feature access until a voucher is redeemed.
 * - expired: read-only history; writes/new recordings are locked.
 * - active/exempt: full access.
 */
export async function assertAccessAllowed(ctx: StoreContext, mode: "read" | "write" = "read", now = Date.now()): Promise<AccessState> {
  const access = await getAccessState(ctx, now);
  if (access.active) return access;
  // Read APIs may return the account's own (empty/history) data; writes and AI stay locked.
  if (mode === "read") return access;
  if (access.status === "none") {
    throw new ApiError(403, "Masukkan kode voucher terlebih dahulu untuk memakai fitur ini.");
  }
  throw new ApiError(403, "Masa gratis sudah habis. Riwayat tetap bisa dibuka, tetapi mencatat atau mengubah data baru dikunci.");
}

/** Backwards-compatible name for write/voice gates. */
export async function assertVoiceAllowed(ctx: StoreContext): Promise<void> {
  await assertAccessAllowed(ctx, "write");
}
