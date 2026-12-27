import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { listAccountsAdmin } from "@/lib/server/growth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? "";
    await requireAdminApi(request, { superOnly: true, auditAction: "view.users", auditTarget: q ? `q=${q.slice(0, 60)}` : "" });
    return Response.json({ items: await listAccountsAdmin(q) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
