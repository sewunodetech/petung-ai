import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { getReferralRewardDays, listReferralsAdmin, REFERRAL_INVITE_DAYS, REFERRAL_REWARD_OPTIONS } from "@/lib/server/growth/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminApi(request, { superOnly: true, auditAction: "view.referrals" });
    return Response.json({
      items: await listReferralsAdmin(),
      rewardDays: await getReferralRewardDays(),
      rewardOptions: [...REFERRAL_REWARD_OPTIONS],
      inviteDays: REFERRAL_INVITE_DAYS,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
