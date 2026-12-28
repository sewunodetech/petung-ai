import "server-only";
import { randomBytes } from "node:crypto";
import { ApiError } from "../http";
import { storeIdForUser } from "../ids";
import type { StoreContext } from "../tenancy";
import { serializeWrite } from "../write-queue";
import { growthDatabase, type SqlExecutor } from "./db";
import { applyGrant, cancelGrantInTx } from "./access";
import { DAY_MS, isValidCode, maskEmail, maskPhone, newId, normalizeCode, remainingDays } from "./util";

export const REFERRAL_REWARD_DAYS_KEY = "referral_reward_days";
export const REFERRAL_REWARD_DAYS = 28;
export const REFERRAL_REWARD_OPTIONS = [14, 28, 30] as const;
export const REFERRAL_INVITE_DAYS = 0;
export const REFERRAL_COOKIE = "sebut_ref";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function getAppSetting(key: string, sql: SqlExecutor): Promise<string | null> {
  const row = (await sql.execute({ sql: "SELECT value FROM app_settings WHERE key=?", args: [key] })).rows[0];
  return row ? String(row.value) : null;
}

export async function setAppSetting(key: string, value: string, now = new Date()): Promise<void> {
  const db = await growthDatabase();
  await db.execute({
    sql: `INSERT INTO app_settings(key,value,updated_at) VALUES (?,?,?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
    args: [key, value, now.toISOString()],
  });
}

/** Active referrer reward (14, 28, or 30 days), stored in app_settings; defaults to 28. */
export async function getReferralRewardDays(sql?: SqlExecutor): Promise<number> {
  const db = sql ?? await growthDatabase();
  const raw = await getAppSetting(REFERRAL_REWARD_DAYS_KEY, db);
  const days = Number(raw);
  return (REFERRAL_REWARD_OPTIONS as readonly number[]).includes(days) ? days : REFERRAL_REWARD_DAYS;
}

/** Admin setting: only affects new rewards; already granted rewards keep their snapshot days. */
export async function setReferralRewardDays(raw: unknown): Promise<number> {
  const days = Number(raw);
  if (!Number.isInteger(days) || !(REFERRAL_REWARD_OPTIONS as readonly number[]).includes(days)) {
    throw new ApiError(400, "Hadiah referral harus 14, 28, atau 30 hari");
  }
  await setAppSetting(REFERRAL_REWARD_DAYS_KEY, String(days));
  return days;
}

function randomCode(): string {
  const bytes = randomBytes(8);
  let code = "";
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

export interface ReferralProfile { storeId: string; userId: string; code: string; path: string; createdAt: string }

export async function ensureReferralProfile(ctx: StoreContext): Promise<ReferralProfile> {
  const db = await growthDatabase();
  const find = async () => {
    const res = await db.execute({
      sql: "SELECT * FROM referral_profiles WHERE store_id=? OR user_id=? ORDER BY CASE WHEN store_id=? THEN 0 ELSE 1 END LIMIT 1",
      args: [ctx.storeId, ctx.userId, ctx.storeId],
    });
    return res.rows[0];
  };
  let row = await find();
  if (!row) {
    const now = new Date().toISOString();
    for (let attempt = 0; attempt < 6 && !row; attempt++) {
      try {
        await db.execute({
          sql: "INSERT INTO referral_profiles(store_id,user_id,code,created_at) VALUES (?,?,?,?)",
          args: [ctx.storeId, ctx.userId, randomCode(), now],
        });
      } catch (error) {
        if (!/UNIQUE constraint failed/i.test(String((error as Error)?.message))) throw error;
      }
      row = await find();
    }
  }
  if (!row) throw new ApiError(500, "Gagal membuat kode referral");
  return { storeId: String(row.store_id), userId: String(row.user_id), code: String(row.code), path: `/r/${String(row.code)}`, createdAt: String(row.created_at) };
}

function displayName(profileValue: unknown, storeName: unknown): string {
  try {
    const parsed = profileValue ? JSON.parse(String(profileValue)) as { name?: string } : {};
    if (parsed.name) return parsed.name.slice(0, 100);
  } catch {}
  return String(storeName || "Warung tanpa nama");
}

export interface ReferralSummaryItem {
  id: string;
  referredName: string;
  status: "pending" | "rewarded" | "cancelled";
  rewardDays: number;
  createdAt: string;
  rewardedAt: string;
  cancelledAt: string;
  cancelReason: string;
}

export async function getReferralSummary(ctx: StoreContext) {
  const profile = await ensureReferralProfile(ctx);
  const db = await growthDatabase();
  const [res, rewardDaysDefault] = await Promise.all([
    db.execute({
      sql: `SELECT r.*, s.name AS store_name, p.value AS profile_value
            FROM referrals r
            LEFT JOIN stores s ON s.id = r.referred_store_id
            LEFT JOIN store_profiles p ON p.store_id = r.referred_store_id
            WHERE r.referrer_store_id = ?
            ORDER BY r.created_at DESC`,
      args: [ctx.storeId],
    }),
    getReferralRewardDays(db),
  ]);
  const items: ReferralSummaryItem[] = res.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    return {
      id: String(row.id),
      referredName: displayName(row.profile_value, row.store_name),
      status: String(row.status) as ReferralSummaryItem["status"],
      rewardDays: Number(row.reward_days ?? 0),
      createdAt: String(row.created_at),
      rewardedAt: String(row.rewarded_at ?? ""),
      cancelledAt: String(row.cancelled_at ?? ""),
      cancelReason: String(row.cancel_reason ?? ""),
    };
  });
  return {
    code: profile.code,
    path: `/r/${profile.code}`,
    inviteDays: REFERRAL_INVITE_DAYS,
    rewardDaysDefault,
    rewardOptions: [...REFERRAL_REWARD_OPTIONS],
    items,
    pendingCount: items.filter((item) => item.status === "pending").length,
    rewardedCount: items.filter((item) => item.status === "rewarded").length,
  };
}

export interface AttributeResult {
  attributed: boolean;
  reason?: string;
  referralId?: string;
  inviteDays?: number;
}

/** Called only for a brand-new account at Google callback time when a referral cookie is present. */
export async function attributeReferralForNewUser(userId: string, rawCode: unknown, now = Date.now()): Promise<AttributeResult> {
  const code = normalizeCode(rawCode);
  if (!userId || !code || !isValidCode(code)) return { attributed: false, reason: "invalid" };
  return serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const profile = (await tx.execute({ sql: "SELECT * FROM referral_profiles WHERE code=?", args: [code] })).rows[0];
      if (!profile) return { attributed: false, reason: "unknown_code" };
      const referredStoreId = storeIdForUser(userId);
      const referrerStoreId = String(profile.store_id);
      const referrerUserId = String(profile.user_id);
      if (referrerStoreId === referredStoreId || referrerUserId === userId) return { attributed: false, reason: "self" };
      const existing = await tx.execute({
        sql: "SELECT 1 FROM referrals WHERE referred_store_id=? OR referred_user_id=? LIMIT 1",
        args: [referredStoreId, userId],
      });
      if (existing.rows.length) return { attributed: false, reason: "already_referred" };

      const nowIso = new Date(now).toISOString();
      const id = newId("rf");
      await tx.execute({
        sql: `INSERT INTO referrals(id,referrer_store_id,referrer_user_id,referred_store_id,referred_user_id,code,status,reward_days,created_at)
              VALUES (?,?,?,?,?,?,'pending',0,?)`,
        args: [id, referrerStoreId, referrerUserId, referredStoreId, userId, code, nowIso],
      });
      // No immediate free days for the invited account: it can redeem a voucher for the 7-day trial.
      // The referrer's reward (active setting: 14, 28, or 30 days; default 28) is granted once,
      // when the invited friend's first Paket 1 payment is approved by admin
      // (rewardReferralForFirstPurchaseInTx).
      await tx.commit();
      return { attributed: true, referralId: id, inviteDays: 0 };
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
}

/**
 * Referrer reward (active admin setting: 14, 28, or 30 days; default 28) is granted once, when
 * the invited friend's first Paket 1 payment is approved by admin. Rejected payments do not
 * reward; a cancelled referral has no reward. Must run inside the payment approval write
 * transaction so approval + reward commit together.
 */
export async function rewardReferralForFirstPurchaseInTx(
  tx: SqlExecutor,
  payerStoreId: string,
  paymentId: string,
  now = Date.now(),
): Promise<{ referralId: string; rewardDays: number } | null> {
  const ref = (await tx.execute({
    sql: "SELECT * FROM referrals WHERE referred_store_id=? AND status='pending' LIMIT 1",
    args: [payerStoreId],
  })).rows[0];
  if (!ref) return null;
  // Only the first approved purchase of the invited friend triggers the reward (once per friend).
  const approved = await tx.execute({
    sql: "SELECT count(*) AS n FROM payment_submissions WHERE store_id=? AND status='approved'",
    args: [payerStoreId],
  });
  if (Number(approved.rows[0]?.n ?? 0) !== 1) return null;
  const rewardDays = await getReferralRewardDays(tx);
  const nowIso = new Date(now).toISOString();
  const updated = await tx.execute({
    sql: "UPDATE referrals SET status='rewarded', reward_days=?, rewarded_at=? WHERE id=? AND status='pending'",
    args: [rewardDays, nowIso, String(ref.id)],
  });
  if (Number(updated.rowsAffected) !== 1) return null;
  const grant = await applyGrant(tx, {
    storeId: String(ref.referrer_store_id), userId: String(ref.referrer_user_id),
    kind: "referral_reward", days: rewardDays, sourceId: paymentId, createdBy: "referral",
  }, now);
  await tx.execute({ sql: "UPDATE referrals SET reward_grant_id=? WHERE id=?", args: [grant.grantId, String(ref.id)] });
  return { referralId: String(ref.id), rewardDays };
}

export interface AdminReferralRow {
  id: string;
  referrerStoreId: string;
  referrerStoreName: string;
  referrerEmailMasked: string;
  referrerPhoneMasked: string;
  referredStoreId: string;
  referredStoreName: string;
  referredEmailMasked: string;
  referredPhoneMasked: string;
  status: "pending" | "rewarded" | "cancelled";
  rewardDays: number;
  rewardEndsAt: string;
  rewardGrantStatus: string;
  inviteEndsAt: string;
  inviteGrantStatus: string;
  rewardRemainingDays: number;
  createdAt: string;
  rewardedAt: string;
  cancelledAt: string;
  cancelledBy: string;
  cancelReason: string;
}

export async function listReferralsAdmin(): Promise<AdminReferralRow[]> {
  const db = await growthDatabase();
  const now = Date.now();
  const res = await db.execute(`
    SELECT r.*,
      rs.name AS referrer_store_name, rp.value AS referrer_profile, ru.email AS referrer_email,
      ds.name AS referred_store_name, dp.value AS referred_profile, du.email AS referred_email,
      rg.ends_at AS reward_ends_at, rg.status AS reward_grant_status,
      ig.ends_at AS invite_ends_at, ig.status AS invite_grant_status
    FROM referrals r
    LEFT JOIN stores rs ON rs.id = r.referrer_store_id
    LEFT JOIN store_profiles rp ON rp.store_id = r.referrer_store_id
    LEFT JOIN users ru ON ru.id = r.referrer_user_id
    LEFT JOIN stores ds ON ds.id = r.referred_store_id
    LEFT JOIN store_profiles dp ON dp.store_id = r.referred_store_id
    LEFT JOIN users du ON du.id = r.referred_user_id
    LEFT JOIN access_grants rg ON rg.id = r.reward_grant_id
    LEFT JOIN access_grants ig ON ig.id = r.invite_grant_id
    ORDER BY r.created_at DESC
  `);
  return res.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const parse = (value: unknown) => { try { return value ? JSON.parse(String(value)) as { name?: string; whatsappNumber?: string } : {}; } catch { return {}; } };
    const rp = parse(row.referrer_profile);
    const dp = parse(row.referred_profile);
    const rewardEndsAt = String(row.reward_ends_at ?? "");
    const activeReward = String(row.reward_grant_status ?? "") === "active" && Date.parse(rewardEndsAt) > now;
    return {
      id: String(row.id),
      referrerStoreId: String(row.referrer_store_id),
      referrerStoreName: rp.name || String(row.referrer_store_name || "Warung tanpa nama"),
      referrerEmailMasked: maskEmail(String(row.referrer_email ?? "")),
      referrerPhoneMasked: maskPhone(rp.whatsappNumber ?? ""),
      referredStoreId: String(row.referred_store_id),
      referredStoreName: dp.name || String(row.referred_store_name || "Akun baru"),
      referredEmailMasked: maskEmail(String(row.referred_email ?? "")),
      referredPhoneMasked: maskPhone(dp.whatsappNumber ?? ""),
      status: String(row.status) as AdminReferralRow["status"],
      rewardDays: Number(row.reward_days ?? 0),
      rewardEndsAt,
      rewardGrantStatus: String(row.reward_grant_status ?? ""),
      inviteEndsAt: String(row.invite_ends_at ?? ""),
      inviteGrantStatus: String(row.invite_grant_status ?? ""),
      rewardRemainingDays: activeReward ? remainingDays(rewardEndsAt, now) : 0,
      createdAt: String(row.created_at),
      rewardedAt: String(row.rewarded_at ?? ""),
      cancelledAt: String(row.cancelled_at ?? ""),
      cancelledBy: String(row.cancelled_by ?? ""),
      cancelReason: String(row.cancel_reason ?? ""),
    };
  });
}

export async function cancelReferral(id: string, actor: string, rawReason: unknown, now = Date.now()): Promise<AdminReferralRow> {
  const reason = String(rawReason ?? "").trim();
  if (reason.length < 3) throw new ApiError(400, "Alasan pembatalan wajib diisi (minimal 3 karakter)");
  await serializeWrite(async () => {
    const db = await growthDatabase();
    const tx = await db.transaction("write");
    try {
      const ref = (await tx.execute({ sql: "SELECT * FROM referrals WHERE id=?", args: [id] })).rows[0];
      if (!ref) throw new ApiError(404, "Referral tidak ditemukan");
      if (String(ref.status) === "cancelled") throw new ApiError(409, "Referral sudah dibatalkan");
      for (const grantId of [String(ref.invite_grant_id ?? ""), String(ref.reward_grant_id ?? "")]) {
        if (grantId) await cancelGrantInTx(tx, grantId, actor, `referral: ${reason}`, now);
      }
      const nowIso = new Date(now).toISOString();
      await tx.execute({
        sql: "UPDATE referrals SET status='cancelled', cancelled_at=?, cancelled_by=?, cancel_reason=? WHERE id=?",
        args: [nowIso, actor.slice(0, 80), reason.slice(0, 300), id],
      });
      await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    } finally {
      tx.close();
    }
  });
  const rows = await listReferralsAdmin();
  const row = rows.find((item) => item.id === id);
  if (!row) throw new ApiError(404, "Referral tidak ditemukan");
  return row;
}

export { DAY_MS };
