import { after } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { resolveStoreContext } from "@/lib/server/tenancy";
import { assertVoiceAllowed } from "@/lib/server/growth/access";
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
    if (user) await assertVoiceAllowed(await resolveStoreContext(req));
  } catch (error) {
    return errorResponse(error, req.signal);
  }
  return handleTranscribe(req, process.env, fetch, user ? after : undefined);
}

export async function GET(req: Request) {
  try {
    const user = await requireSession(req);
    return Response.json({ audioDatasetAvailable: Boolean(user && datasetTarget(process.env)) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, req.signal);
  }
}
