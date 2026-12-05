export class ApiError extends Error {
  constructor(public status: number, message: string, public retryAfter?: string) {
    super(message);
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "body harus JSON object");
  }
  return value as Record<string, unknown>;
}

export function fields(value: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new ApiError(400, "field tidak dikenal");
  }
}

export async function readBytes(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new ApiError(413, "data melebihi batas upload");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export async function readJSON(request: Request) {
  const bytes = await readBytes(request.body, 128 * 1024);
  try {
    return object(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "body JSON tidak valid");
  }
}

export function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export function errorResponse(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return json({ error: "request dibatalkan" }, 408);
  if (error instanceof ApiError) {
    const response = json({ error: error.message }, error.status);
    if (error.retryAfter) response.headers.set("Retry-After", error.retryAfter);
    return response;
  }
  console.error("API processing failed", error instanceof Error ? error.name : "unknown error");
  return json({ error: "pemrosesan gagal; periksa konfigurasi dan log server" }, 500);
}
