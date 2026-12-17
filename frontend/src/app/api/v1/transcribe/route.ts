import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http";
import { handleTranscribe } from "@/lib/server/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export async function POST(req: Request) {
  try {
    await requireSession(req);
  } catch (error) {
    return errorResponse(error, req.signal);
  }
  return handleTranscribe(req);
}
