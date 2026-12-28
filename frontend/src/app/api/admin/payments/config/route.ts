import { assertSameOrigin } from "../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { updatePaymentConfig } from "@/lib/server/growth/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const config = await updatePaymentConfig(await adminJson(request), admin.username);
    await auditAdmin(request, admin, "payment.config.update", `${config.name} · Rp${config.price} · ${config.days} hari`);
    return Response.json({ config }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
