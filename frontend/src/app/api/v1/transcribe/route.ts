import { handleTranscribe } from "@/lib/server/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export function POST(req: Request) {
  return handleTranscribe(req);
}
