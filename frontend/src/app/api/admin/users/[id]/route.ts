import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { getAccountAdmin } from "@/lib/server/growth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    await requireAdminApi(request, { superOnly: true, auditAction: "view.user", auditTarget: id });
    return Response.json({ account: await getAccountAdmin(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
