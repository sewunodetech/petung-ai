import { apiErrorResponse, requireAdminApi } from "@/lib/server/admin/api";
import { getAdminPaymentProof } from "@/lib/server/growth/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const cleanId = decodeURIComponent(id);
    await requireAdminApi(request, { superOnly: true, auditAction: "view.payment_proof", auditTarget: cleanId.slice(0, 80) });
    const proof = await getAdminPaymentProof(cleanId);
    return new Response(Buffer.from(proof.bytes), {
      status: 200,
      headers: {
        "Content-Type": proof.mime,
        "Cache-Control": "private, no-store, max-age=0",
        "Content-Disposition": `inline; filename="bukti-bayar-${cleanId.replace(/[^a-zA-Z0-9_-]/g, "")}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
