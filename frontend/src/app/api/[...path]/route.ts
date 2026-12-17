import { getMenu, replaceMenu } from "@/lib/server/menu";
import { getProfile, saveProfile } from "@/lib/server/profile";
import { createStore, listStores, updateStore } from "@/lib/server/stores";
import { parseOrder, parseReceipt, summarizeOwnerBatch } from "@/lib/server/ai";
import { requireSession } from "@/lib/server/auth";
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
    await requireSession(request);
    if (endpoint === "v1/menu") {
      if (method === "GET") {
        const includeArchived = params.get("includeArchived") === "1" || params.get("includeArchived") === "true";
        return json(await getMenu({ includeArchived }));
      }
      if (method === "PUT") {
        const body = await readJSON(request);
        fields(body, ["items"]);
        return json(await replaceMenu(body.items));
      }
    }
    if (endpoint === "v1/settings/profile") {
      if (method === "GET") return json(await getProfile());
      if (method === "PUT") return json(await saveProfile(await readJSON(request)));
    }
    if (endpoint === "v1/stores") {
      if (method === "GET") return json(await listStores());
      if (method === "POST") return json(await createStore(await readJSON(request)), 201);
    }
    if (path.length === 3 && path[0] === "v1" && path[1] === "stores" && method === "PATCH") return json(await updateStore(path[2], await readJSON(request)));
    if (endpoint === "v1/orders/parse" && method === "POST") return json(await parseOrder(await readJSON(request), request.signal));
    if (endpoint === "v1/owner/batches" && method === "POST") return json(await saveVoiceBatch(await readJSON(request)), 201);
    if (endpoint === "v1/owner/batches/summarize" && method === "POST") return json(await summarizeOwnerBatch(await readJSON(request), request.signal));
    if (endpoint === "v1/receipts/parse" && method === "POST") return json(await parseReceipt(request));
    if (endpoint === "v1/transactions") {
      if (method === "GET") {
        // transactions have no store_id until migration stores_v1: other warung are empty
        const storeId = params.get("storeId");
        if (storeId && storeId !== "default") return json([]);
        return json(await listTransactions(params));
      }
      if (method === "POST") return json(await createTransaction(await readJSON(request)), 201);
    }
    if (path.length === 3 && path[0] === "v1" && path[1] === "transactions") {
      if (method === "PATCH") return json(await patchTransaction(path[2], await readJSON(request)));
      if (method === "DELETE") {
        await deleteTransaction(path[2]);
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
      }
    }
    if (endpoint === "v1/summary" && method === "GET") {
      const range = params.get("range") || "daily";
      if (range !== "daily" && range !== "weekly") throw new ApiError(400, "range harus daily/weekly");
      return json(await summarize(range));
    }
    const known = ["healthz", "v1/menu", "v1/settings/profile", "v1/stores", "v1/orders/parse", "v1/owner/batches", "v1/owner/batches/summarize", "v1/receipts/parse", "v1/transactions", "v1/summary"].includes(endpoint) || (path.length === 3 && path[0] === "v1" && (path[1] === "transactions" || path[1] === "stores"));
    throw new ApiError(known ? 405 : 404, known ? "method tidak diizinkan" : "endpoint tidak ditemukan");
  } catch (error) {
    return errorResponse(error, request.signal);
  } finally {
    activeRequests--;
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
