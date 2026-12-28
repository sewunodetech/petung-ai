import "server-only";
import type { StoreContext } from "../tenancy";
import { getAccessState } from "./access";
import { growthDatabase } from "./db";
import { getReferralSummary } from "./referral";
import { remainingDays } from "./util";
import { isPaymentAdminReady } from "./payments";

export async function getAccountOverview(ctx: StoreContext) {
  const timeZone = "Asia/Jakarta";
  const access = await getAccessState(ctx);
  const paymentsOpen = await isPaymentAdminReady();
  const referral = await getReferralSummary(ctx);
  const db = await growthDatabase();
  const redemption = (await db.execute({
    sql: `SELECT r.code_norm, r.days, r.redeemed_at, g.ends_at, g.status
          FROM voucher_redemptions r LEFT JOIN access_grants g ON g.id = r.grant_id
          WHERE r.store_id = ? LIMIT 1`,
    args: [ctx.storeId],
  })).rows[0];
  return {
    access: {
      active: access.active,
      status: access.status,
      source: access.source,
      endsAt: access.endsAt,
      remainingDays: access.remainingDays,
      remainingMs: access.remainingMs,
      revokedAt: access.revokedAt,
      revokeReason: access.revokeReason,
      enforcementEnabled: access.enforcementEnabled,
      exempt: access.status === "exempt",
    },
    voucher: redemption ? {
      used: true, code: String(redemption.code_norm), days: Number(redemption.days),
      redeemedAt: String(redemption.redeemed_at), endsAt: String(redemption.ends_at ?? ""),
      status: String(redemption.status ?? ""),
      remainingDays: remainingDays(String(redemption.ends_at ?? "")),
    } : { used: false, code: "", days: 0, redeemedAt: "", endsAt: "", status: "", remainingDays: 0 },
    referral,
    paymentsOpen,
    timeZone,
  };
}
