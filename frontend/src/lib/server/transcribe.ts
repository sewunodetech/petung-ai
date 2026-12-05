import "server-only";

type Env = Record<string, string | undefined>;
export type TranscribeProvider = "groq" | "server";

export const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const GROQ_MODEL = "whisper-large-v3-turbo";
const MAX_AUDIO = 8 * 1024 * 1024;

function normalizeUrl(raw?: string) {
  const value = raw?.trim();
  if (!value) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, "")}`;
}

/** TRANSCRIBE_PROVIDER=groq|server (default groq); groq without GROQ_API_KEY falls back to server. */
export function resolveProvider(env: Env = process.env): { provider: TranscribeProvider; fallback: boolean; serverUrl: string } {
  const serverUrl = normalizeUrl(env.TRANSCRIBE_SERVER_URL || env.NEXT_PUBLIC_TRANSCRIBE_URL);
  const wanted = env.TRANSCRIBE_PROVIDER?.trim().toLowerCase() === "server" ? "server" : "groq";
  if (wanted === "groq" && !env.GROQ_API_KEY?.trim()) return { provider: "server", fallback: true, serverUrl };
  return { provider: wanted, fallback: false, serverUrl };
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

function upstreamFailure(provider: TranscribeProvider, res: Response, detail: string) {
  const headers: Record<string, string> = { "X-Transcribe-Provider": provider };
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) headers["Retry-After"] = retryAfter;
  if (res.status === 429) return json({ error: "Batas transkripsi tercapai, coba lagi sebentar.", provider }, 429, headers);
  if (res.status === 503) return json({ error: "Server transkripsi sibuk.", provider }, 503, headers);
  return json({ error: `Transkripsi gagal (${provider} ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`, provider }, 502, headers);
}

export async function handleTranscribe(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch) {
  const { provider, fallback, serverUrl } = resolveProvider(env);
  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "Kirim multipart/form-data dengan field audio." }, 400); }
  const audio = form.get("audio");
  if (!(audio instanceof Blob) || !audio.size) return json({ error: "Field audio wajib diisi." }, 400);
  if (audio.size > MAX_AUDIO) return json({ error: "Audio maksimal 8 MiB." }, 413);
  const name = audio instanceof File && audio.name ? audio.name : "audio.webm";
  const started = Date.now();
  const upstream = new FormData();
  upstream.append("file", audio, name);
  let res: Response;
  try {
    if (provider === "groq") {
      upstream.append("model", GROQ_MODEL);
      upstream.append("language", "id");
      upstream.append("response_format", "json");
      upstream.append("temperature", "0");
      res = await fetcher(GROQ_URL, {
        method: "POST", body: upstream, headers: { Authorization: `Bearer ${env.GROQ_API_KEY!.trim()}` },
        signal: AbortSignal.timeout(60_000),
      });
    } else {
      if (!serverUrl) return json({ error: "Server transkripsi belum dikonfigurasi. Pakai ketik manual.", provider }, 503);
      const body = new FormData();
      body.append("audio", audio, name);
      res = await fetcher(serverUrl, { method: "POST", body, signal: AbortSignal.timeout(120_000) });
    }
  } catch (cause) {
    return json({ error: `Transkripsi tidak terhubung (${provider}): ${(cause as Error).message}`, provider }, 502, { "X-Transcribe-Provider": provider });
  }
  if (!res.ok) return upstreamFailure(provider, res, await res.text().catch(() => ""));
  const data = await res.json().catch(() => null) as { text?: unknown } | null;
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  return json({ text, language: "id-ID", provider, fallback, upstreamMs: Date.now() - started }, 200, { "X-Transcribe-Provider": provider });
}
