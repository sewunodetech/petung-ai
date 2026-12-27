import { assertSameOrigin } from "../../../_shared";
import { adminJson, apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { setStoreDemo } from "@/lib/server/growth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const { id } = await context.params;
    const body = await adminJson(request);
    const demo = body.demo === true || body.demo === 1 || body.demo === "1";
    const result = await setStoreDemo(id, demo);
    await auditAdmin(request, admin, "user.demo.set", `${id} demo=${demo ? 1 : 0}`);
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
