import { assertSameOrigin } from "../../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { cancelReferral } from "@/lib/server/growth/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const body = await adminJson(request);
    const referral = await cancelReferral(id, admin.username, body.reason);
    await auditAdmin(request, admin, "referral.cancel", `${id} alasan=${String(body.reason ?? "").trim()}`.slice(0, 200));
    return Response.json({ referral }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
