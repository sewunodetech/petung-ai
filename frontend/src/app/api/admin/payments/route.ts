import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { listAdminPayments, pendingPaymentCount } from "@/lib/server/growth/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminApi(request, { superOnly: true, auditAction: "view.payments" });
    const data = await listAdminPayments();
    return Response.json({ ...data, pending: await pendingPaymentCount() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
