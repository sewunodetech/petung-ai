import { after } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { storeContextForUserId } from "@/lib/server/tenancy";
import { assertAccessAllowed } from "@/lib/server/growth/access";
import { consumeAiLimit } from "@/lib/server/ai-limits";
import { errorResponse } from "@/lib/server/http";
import { datasetTarget } from "@/lib/server/stt-audio-dataset";
import { handleTranscribe } from "@/lib/server/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireSession(req);
    const ctx = await storeContextForUserId(user?.id ?? "");
    await assertAccessAllowed(ctx, "write");
    await consumeAiLimit(ctx, "voice");
  } catch (error) {
    return errorResponse(error, req.signal);
  }
  return handleTranscribe(req, process.env, fetch, user ? after : undefined);
}

export async function GET(req: Request) {
  try {
    const user = await requireSession(req);
    if (user) await assertAccessAllowed(await storeContextForUserId(user.id), "read");
    return Response.json({ audioDatasetAvailable: Boolean(user && datasetTarget(process.env)) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, req.signal);
  }
}
