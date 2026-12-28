import { assertSameOrigin } from "../../../_shared";
import { apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { approvePayment } from "@/lib/server/growth/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const result = await approvePayment(decodeURIComponent(id), admin.username);
    await auditAdmin(request, admin, "payment.approve", `${result.payment.code} · ${result.payment.days} hari`);
    return Response.json({ payment: result.payment, access: result.access, referralReward: result.referralReward }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
