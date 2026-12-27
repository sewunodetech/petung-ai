import "server-only";
import { ApiError } from "../http";
import { storeIdForUser } from "../ids";
import type { StoreContext } from "../tenancy";
import { grantAccess, getAccessState, revokeAccess, type AccessState } from "./access";
import { growthDatabase } from "./db";
import { migrateAdminMetricsV1 } from "../migrations/admin-metrics-v1";
import { maskEmail, maskPhone, remainingDays } from "./util";

export interface AdminAccountRow {
  userId: string;
  displayName: string;
  storeId: string;
  storeName: string;
  emailMasked: string;
  phoneMasked: string;
  createdAt: string;
  isDemo: boolean;
  access: AccessState;
}

export async function listAccountsAdmin(query?: string): Promise<AdminAccountRow[]> {
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  const q = String(query ?? "").trim().toLowerCase().slice(0, 80);
  const like = `%${q.replace(/[%_]/g, "\\$&")}%`;
  const res = await db.execute({
    sql: `SELECT u.id AS user_id, u.name AS user_name, u.email, u.created_at,
            s.id AS store_id, s.name AS store_name, COALESCE(s.is_demo,0) AS is_demo, p.value AS profile_value,
            sa.expires_at, sa.revoked_at, sa.revoke_reason,
            CASE WHEN e.user_id IS NULL THEN 0 ELSE 1 END AS exempt
          FROM users u
          LEFT JOIN stores s ON s.user_id = u.id
          LEFT JOIN store_profiles p ON p.store_id = s.id
          LEFT JOIN store_access sa ON sa.store_id = s.id
          LEFT JOIN access_exempt e ON e.user_id = u.id
          ${q ? "WHERE lower(u.email) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(s.name,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(p.value,'')) LIKE ? ESCAPE '\\'" : ""}
          ORDER BY u.created_at DESC LIMIT 100`,
    args: q ? [like, like, like, like] : [],
  });
  const now = Date.now();
  const enforcementEnabled = (await import("./access")).isEnforcementEnabled();
  return res.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const userId = String(row.user_id);
    const storeId = row.store_id ? String(row.store_id) : storeIdForUser(userId);
    let profile: { name?: string; whatsappNumber?: string } = {};
    try { profile = row.profile_value ? JSON.parse(String(row.profile_value)) : {}; } catch {}
    const exempt = Number(row.exempt) === 1;
    const endsMs = row.expires_at ? Date.parse(String(row.expires_at)) : NaN;
    const active = exempt || (Number.isFinite(endsMs) && endsMs > now && !row.revoked_at);
    const access: AccessState = {
      active,
      status: exempt ? "exempt" : active ? "active" : Number.isFinite(endsMs) ? "expired" : "none",
      source: "" as AccessState["source"],
      endsAt: Number.isFinite(endsMs) ? new Date(endsMs).toISOString() : null,
      remainingDays: exempt ? null : active ? Math.ceil((endsMs - now) / 86_400_000) : 0,
      remainingMs: exempt ? null : active ? endsMs - now : 0,
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
      revokeReason: String(row.revoke_reason ?? ""),
      enforcementEnabled,
    };
    return {
      userId,
      displayName: String(row.user_name || "Tanpa nama"),
      storeId,
      storeName: profile.name || String(row.store_name || "Belum ada nama toko"),
      emailMasked: maskEmail(String(row.email ?? "")),
      phoneMasked: maskPhone(profile.whatsappNumber ?? ""),
      createdAt: String(row.created_at ?? ""),
      isDemo: Number(row.is_demo) === 1,
      access,
    };
  });
}

async function accountContext(userId: string): Promise<{ ctx: StoreContext; user: { id: string; email: string; name: string } }> {
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  const userRow = (await db.execute({ sql: "SELECT id,email,name FROM users WHERE id=?", args: [userId] })).rows[0];
  if (!userRow) throw new ApiError(404, "Akun tidak ditemukan");
  const storeRow = (await db.execute({ sql: "SELECT id FROM stores WHERE user_id=? LIMIT 1", args: [userId] })).rows[0];
  const storeId = storeRow ? String(storeRow.id) : storeIdForUser(userId);
  return {
    ctx: { storeId, userId },
    user: { id: String(userRow.id), email: String(userRow.email), name: String(userRow.name ?? "") },
  };
}

export async function getAccountAdmin(userId: string): Promise<AdminAccountRow & { recentGrants: { id: string; kind: string; days: number; startsAt: string; endsAt: string; status: string; cancelReason: string; createdAt: string }[] }> {
  const { ctx } = await accountContext(userId);
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  const list = await listAccountsAdmin(userId);
  // Search by user id is exact; when not found via LIKE (masked), build from direct row.
  let base = list.find((row) => row.userId === userId);
  if (!base) {
    const rows = await db.execute({
      sql: `SELECT u.id AS user_id, u.name AS user_name, u.email, u.created_at,
              s.id AS store_id, s.name AS store_name, COALESCE(s.is_demo,0) AS is_demo, p.value AS profile_value,
              sa.expires_at, sa.revoked_at, sa.revoke_reason,
              CASE WHEN e.user_id IS NULL THEN 0 ELSE 1 END AS exempt
            FROM users u LEFT JOIN stores s ON s.user_id=u.id LEFT JOIN store_profiles p ON p.store_id=s.id
            LEFT JOIN store_access sa ON sa.store_id=s.id LEFT JOIN access_exempt e ON e.user_id=u.id
            WHERE u.id=? LIMIT 1`,
      args: [userId],
    });
    const raw = rows.rows[0] as Record<string, unknown> | undefined;
    if (!raw) throw new ApiError(404, "Akun tidak ditemukan");
    let profile: { name?: string; whatsappNumber?: string } = {};
    try { profile = raw.profile_value ? JSON.parse(String(raw.profile_value)) : {}; } catch {}
    const exempt = Number(raw.exempt) === 1;
    const endsMs = raw.expires_at ? Date.parse(String(raw.expires_at)) : NaN;
    const now = Date.now();
    const active = exempt || (Number.isFinite(endsMs) && endsMs > now && !raw.revoked_at);
    base = {
      userId,
      displayName: String(raw.user_name || "Tanpa nama"),
      storeId: raw.store_id ? String(raw.store_id) : storeIdForUser(userId),
      storeName: profile.name || String(raw.store_name || "Belum ada nama toko"),
      emailMasked: maskEmail(String(raw.email ?? "")),
      phoneMasked: maskPhone(profile.whatsappNumber ?? ""),
      createdAt: String(raw.created_at ?? ""),
      isDemo: Number(raw.is_demo) === 1,
      access: {
        active,
        status: exempt ? "exempt" : active ? "active" : Number.isFinite(endsMs) ? "expired" : "none",
        source: "" as AccessState["source"],
        endsAt: Number.isFinite(endsMs) ? new Date(endsMs).toISOString() : null,
        remainingDays: exempt ? null : active ? Math.ceil((endsMs - now) / 86_400_000) : 0,
        remainingMs: exempt ? null : active ? endsMs - now : 0,
        revokedAt: raw.revoked_at ? String(raw.revoked_at) : null,
        revokeReason: String(raw.revoke_reason ?? ""),
        enforcementEnabled: (await import("./access")).isEnforcementEnabled(),
      },
    };
  }
  const grants = await db.execute({
    sql: "SELECT id,kind,days,starts_at,ends_at,status,cancel_reason,created_at FROM access_grants WHERE store_id=? ORDER BY created_at DESC LIMIT 30",
    args: [ctx.storeId],
  });
  return {
    ...base,
    recentGrants: grants.rows.map((raw) => {
      const row = raw as Record<string, unknown>;
      return {
        id: String(row.id), kind: String(row.kind), days: Number(row.days),
        startsAt: String(row.starts_at), endsAt: String(row.ends_at), status: String(row.status),
        cancelReason: String(row.cancel_reason ?? ""), createdAt: String(row.created_at),
      };
    }),
  };
}

export async function extendAccountAccess(userId: string, rawDays: unknown, rawReason: unknown, actor: string) {
  const days = Number(rawDays);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new ApiError(400, "Perpanjangan harus 1–365 hari");
  const reason = String(rawReason ?? "").trim();
  if (reason.length < 3) throw new ApiError(400, "Alasan perpanjangan wajib diisi (minimal 3 karakter)");
  const { ctx } = await accountContext(userId);
  const grant = await grantAccess({
    storeId: ctx.storeId, userId: ctx.userId, kind: "admin_extend", days,
    sourceId: `admin:${reason}`.slice(0, 120), createdBy: actor,
  });
  return { grant, access: await getAccessState(ctx) };
}

export async function revokeAccountAccess(userId: string, rawReason: unknown, actor: string) {
  const reason = String(rawReason ?? "").trim();
  if (reason.length < 3) throw new ApiError(400, "Alasan pencabutan wajib diisi (minimal 3 karakter)");
  const { ctx } = await accountContext(userId);
  const access = await revokeAccess(ctx, actor, reason);
  return { access };
}

export { remainingDays };

/** Mark/unmark the account's store as demo so analytics exclude it. */
export async function setStoreDemo(userId: string, demo: boolean): Promise<{ storeId: string; isDemo: boolean }> {
  const db = await growthDatabase();
  await migrateAdminMetricsV1(db);
  const store = (await db.execute({ sql: "SELECT id FROM stores WHERE user_id=? LIMIT 1", args: [userId] })).rows[0];
  if (!store) throw new ApiError(404, "Toko untuk akun ini belum ada");
  const storeId = String(store.id);
  await db.execute({ sql: "UPDATE stores SET is_demo=? WHERE id=?", args: [demo ? 1 : 0, storeId] });
  return { storeId, isDemo: demo };
}
