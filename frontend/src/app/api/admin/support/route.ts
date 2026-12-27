import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { listSupportTicketsAdmin } from "@/lib/server/growth/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? "";
    await requireAdminApi(request, { superOnly: true, auditAction: "view.support", auditTarget: status ? `status=${status}` : "" });
    return Response.json({ items: await listSupportTicketsAdmin({ status }) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
