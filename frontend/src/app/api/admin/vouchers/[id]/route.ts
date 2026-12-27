import { assertSameOrigin } from "../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { updateVoucher } from "@/lib/server/growth/voucher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const voucher = await updateVoucher(id, await adminJson(request), admin.username);
    await auditAdmin(request, admin, "voucher.update", `${voucher.code} active=${voucher.active ? 1 : 0} max=${voucher.maxUses ?? "∞"} days=${voucher.days}`);
    return Response.json({ voucher }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
