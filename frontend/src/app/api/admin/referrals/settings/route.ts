import { assertSameOrigin } from "../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { setReferralRewardDays } from "@/lib/server/growth/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const body = await adminJson(request);
    const rewardDays = await setReferralRewardDays(body.rewardDays);
    await auditAdmin(request, admin, "referral.settings", `reward_days=${rewardDays}`);
    return Response.json({ rewardDays }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
