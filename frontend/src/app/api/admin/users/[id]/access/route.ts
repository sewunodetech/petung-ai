import { assertSameOrigin } from "../../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { extendAccountAccess, revokeAccountAccess } from "@/lib/server/growth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const body = await adminJson(request);
    const action = String(body.action ?? "");
    const reason = String(body.reason ?? "").trim();
    if (action === "extend") {
      const result = await extendAccountAccess(id, body.days, reason, admin.username);
      await auditAdmin(request, admin, "user.access.extend", `${id} +${String(body.days)} hari · ${reason}`.slice(0, 200));
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "revoke") {
      const result = await revokeAccountAccess(id, reason, admin.username);
      await auditAdmin(request, admin, "user.access.revoke", `${id} · ${reason}`.slice(0, 200));
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ error: "Aksi harus extend atau revoke" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
