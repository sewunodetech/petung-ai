import { getMenu, replaceMenu } from "@/lib/server/menu";
import { getProfile, saveProfile } from "@/lib/server/profile";
import { createStore, listStores, updateStore } from "@/lib/server/stores";
import { parseOrder, parseReceipt, summarizeOwnerBatch } from "@/lib/server/ai";
import { resolveStoreContext } from "@/lib/server/tenancy";
import { assertAccessAllowed } from "@/lib/server/growth/access";
import { consumeAiLimit } from "@/lib/server/ai-limits";
import { createSupportTicket, listSupportTicketsForUser, replySupportTicketAsUser } from "@/lib/server/growth/support";
import { redeemVoucher } from "@/lib/server/growth/voucher";
import { getAccountOverview } from "@/lib/server/growth/account";
import { getOwnPaymentProof, getQrisImage, getUserPayments, submitPayment } from "@/lib/server/growth/payments";
import { ApiError, errorResponse, fields, json, readJSON } from "@/lib/server/http";
import { saveVoiceBatch, createTransaction, deleteTransaction, listTransactions, patchTransaction, summarize } from "@/lib/server/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

let activeRequests = 0;

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  if (activeRequests >= 24) {
    const response = json({ error: "antrean penuh, coba lagi" }, 503);
    response.headers.set("Retry-After", "2");
    return response;
  }
  activeRequests++;
  try {
    const origin = request.headers.get("Origin");
    if (origin && origin !== new URL(request.url).origin) throw new ApiError(403, "origin tidak diizinkan");
    const { path } = await context.params;
    const endpoint = path.join("/");
    const method = request.method;
    const params = new URL(request.url).searchParams;
    if (endpoint === "healthz" && method === "GET") return json({ status: "ok", llmConfigured: Boolean(process.env.LLM_URL || process.env.LLM_FALLBACK_URL) });
    const ctx = await resolveStoreContext(request);
    const paymentProof = path.length === 4 && path[0] === "v1" && path[1] === "payments" && path[3] === "proof";
    const alwaysAllowed = endpoint === "v1/access" || endpoint === "v1/vouchers/redeem" || endpoint === "v1/support"
      || (path.length === 4 && path[0] === "v1" && path[1] === "support" && path[3] === "messages")
      || endpoint === "v1/settings/profile" || endpoint === "v1/payments" || endpoint === "v1/payments/qris" || paymentProof;
    if (!alwaysAllowed) await assertAccessAllowed(ctx, method === "GET" ? "read" : "write");
    if (endpoint === "v1/menu") {
      if (method === "GET") {
        const includeArchived = params.get("includeArchived") === "1" || params.get("includeArchived") === "true";
        return json(await getMenu(ctx, { includeArchived }));
      }
      if (method === "PUT") {
        const body = await readJSON(request);
        fields(body, ["items"]);
        return json(await replaceMenu(ctx, body.items));
      }
    }
    if (endpoint === "v1/settings/profile") {
      if (method === "GET") return json(await getProfile(ctx));
      if (method === "PUT") return json(await saveProfile(ctx, await readJSON(request)));
    }
    if (endpoint === "v1/stores") {
      if (method === "GET") return json(await listStores(ctx));
      if (method === "POST") return json(await createStore(ctx, await readJSON(request)), 201);
    }
    if (path.length === 3 && path[0] === "v1" && path[1] === "stores" && method === "PATCH") return json(await updateStore(ctx, path[2], await readJSON(request)));
    if (endpoint === "v1/orders/parse" && method === "POST") { await consumeAiLimit(ctx, "voice"); return json(await parseOrder(ctx, await readJSON(request), request.signal)); }
    if (endpoint === "v1/owner/batches" && method === "POST") return json(await saveVoiceBatch(ctx, await readJSON(request)), 201);
    if (endpoint === "v1/owner/batches/summarize" && method === "POST") { await consumeAiLimit(ctx, "voice"); return json(await summarizeOwnerBatch(await readJSON(request), request.signal)); }
    if (endpoint === "v1/receipts/parse" && method === "POST") { await consumeAiLimit(ctx, "receipt"); return json(await parseReceipt(request)); }
    if (endpoint === "v1/transactions") {
      if (method === "GET") return json(await listTransactions(ctx, params));
      if (method === "POST") {
        const body = await readJSON(request);
        return json(await createTransaction(ctx, body), 201);
      }
    }
    if (path.length === 3 && path[0] === "v1" && path[1] === "transactions") {
      if (method === "PATCH") return json(await patchTransaction(ctx, path[2], await readJSON(request)));
      if (method === "DELETE") {
        await deleteTransaction(ctx, path[2]);
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      }
    }
    if (endpoint === "v1/summary" && method === "GET") {
      const range = params.get("range") || "daily";
      if (range !== "daily" && range !== "weekly") throw new ApiError(400, "range harus daily/weekly");
      return json(await summarize(ctx, range));
    }
    if (endpoint === "v1/access" && method === "GET") return json(await getAccountOverview(ctx));
    if (endpoint === "v1/vouchers/redeem" && method === "POST") {
      const body = await readJSON(request);
      fields(body, ["code"]);
      return json(await redeemVoucher(ctx, body.code));
    }
    if (endpoint === "v1/payments") {
      if (method === "GET") return json(await getUserPayments(ctx));
      if (method === "POST") return json(await submitPayment(ctx, request), 201);
    }
    if (endpoint === "v1/payments/qris" && method === "GET") {
      const image = await getQrisImage();
      return new Response(Buffer.from(image.bytes), {
        status: 200,
        headers: { "Content-Type": image.mime, "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" },
      });
    }
    if (paymentProof) {
      const id = decodeURIComponent(path[2]);
      if (method === "GET") {
        const proof = await getOwnPaymentProof(ctx, id);
        return new Response(Buffer.from(proof.bytes), {
          status: 200,
          headers: {
            "Content-Type": proof.mime,
            "Cache-Control": "private, no-store, max-age=0",
            "Content-Disposition": `inline; filename="bukti-bayar-${id.replace(/[^a-zA-Z0-9_-]/g, "")}"`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }
    if (endpoint === "v1/support") {
      if (method === "GET") return json(await listSupportTicketsForUser(ctx));
      if (method === "POST") return json(await createSupportTicket(ctx, await readJSON(request)), 201);
    }
    if (path.length === 4 && path[0] === "v1" && path[1] === "support" && path[3] === "messages" && method === "POST") {
      const body = await readJSON(request);
      fields(body, ["message"]);
      return json(await replySupportTicketAsUser(ctx, path[2], body.message), 201);
    }
    const known = ["healthz", "v1/menu", "v1/settings/profile", "v1/stores", "v1/orders/parse", "v1/owner/batches", "v1/owner/batches/summarize", "v1/receipts/parse", "v1/transactions", "v1/summary", "v1/access", "v1/vouchers/redeem", "v1/support", "v1/payments", "v1/payments/qris"].includes(endpoint) || paymentProof || (path.length === 3 && path[0] === "v1" && (path[1] === "transactions" || path[1] === "stores")) || (path.length === 4 && path[0] === "v1" && path[1] === "support" && path[3] === "messages");
    throw new ApiError(known ? 405 : 404, known ? "method tidak diizinkan" : "endpoint tidak ditemukan");
  } catch (error) {
    return errorResponse(error, request.signal);
  } finally {
    activeRequests--;
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
