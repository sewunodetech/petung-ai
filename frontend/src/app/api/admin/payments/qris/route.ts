import { assertSameOrigin } from "../../_shared";
import { apiErrorResponse, auditAdmin, requireAdminApi } from "@/lib/server/admin/api";
import { MAX_PROOF_BYTES } from "@/lib/server/payment-image";
import { getQrisImage, updateQrisImage } from "@/lib/server/growth/payments";
import { ApiError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const admin = await requireAdminApi(request, { superOnly: true });
    const declared = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declared) && declared > MAX_PROOF_BYTES + 1_000_000) throw new ApiError(413, "Ukuran gambar QRIS maksimal 5 MB.");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Form unggah QRIS tidak valid.");
    }
    const file = form.get("qris");
    if (!file || typeof file === "string") throw new ApiError(400, "Pilih gambar QRIS terlebih dahulu.");
    const upload = file as File;
    if (!upload.size) throw new ApiError(400, "Pilih gambar QRIS terlebih dahulu.");
    if (upload.size > MAX_PROOF_BYTES) throw new ApiError(413, "Ukuran gambar QRIS maksimal 5 MB.");
    const config = await updateQrisImage(new Uint8Array(await upload.arrayBuffer()), admin.username);
    await auditAdmin(request, admin, "payment.qris.update", `${config.qrisUpdatedAt} (${upload.size} bytes)`);
    return Response.json({ config }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function GET(request: Request) {
  try {
    await requireAdminApi(request, { superOnly: true });
    const image = await getQrisImage();
    return new Response(Buffer.from(image.bytes), {
      status: 200,
      headers: { "Content-Type": image.mime, "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
