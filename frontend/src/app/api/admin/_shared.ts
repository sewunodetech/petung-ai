import { ApiError } from "@/lib/server/http";

/** Same-origin check for admin form posts (cookie is SameSite=Strict as well). */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (origin && host && new URL(origin).host !== host) throw new ApiError(403, "origin tidak diizinkan");
}

export const seeOther = (request: Request, path: string, extra?: HeadersInit) => {
  const headers = new Headers(extra);
  headers.set("Location", path); // relative: stays on the host the browser used
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 303, headers });
};
