import { assertSameOrigin } from "../../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { rejectPayment } from "@/lib/server/growth/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const body = await adminJson(request);
    const payment = await rejectPayment(decodeURIComponent(id), body.reason, admin.username);
    await auditAdmin(request, admin, "payment.reject", payment.code);
    return Response.json({ payment }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
