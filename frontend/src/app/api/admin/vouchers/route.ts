import { assertSameOrigin } from "../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { createVoucher, listVoucherRedemptions, listVouchers } from "@/lib/server/growth/voucher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdminApi(request, { superOnly: true, auditAction: "view.vouchers" });
    return Response.json({ vouchers: await listVouchers(), redemptions: await listVoucherRedemptions() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const input = await adminJson(request);
    const voucher = await createVoucher(input, admin.username);
    await auditAdmin(request, admin, "voucher.create", `${voucher.code} (${voucher.days} hari)`);
    return Response.json({ voucher }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
