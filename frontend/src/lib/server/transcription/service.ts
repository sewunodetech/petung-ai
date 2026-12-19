import "server-only";
import { deepgramAdapter, serverAdapter, whisperAdapter } from "./adapters";
import { TranscriptionError, type Env, type TranscribeProvider, type TranscriptionInput, type TranscriptionPort } from "./port";

function goEndpoint(raw?: string) {
  const value = raw?.trim();
  if (!value) return "";
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    // A legacy public OpenRouter URL must never become a second, anonymous Go request.
    if (!["https:", "http:"].includes(url.protocol) || url.hostname === "openrouter.ai") return "";
    if (url.pathname === "/") url.pathname = "/v1/transcribe";
    return url.toString();
  } catch {
    return "";
  }
}

export function resolveProvider(env: Env = process.env): { provider: TranscribeProvider; fallback: boolean; serverUrl: string } {
  const serverUrl = goEndpoint(env.TRANSCRIBE_SERVER_URL || env.NEXT_PUBLIC_TRANSCRIBE_URL);
  const wanted = env.TRANSCRIBE_PROVIDER?.trim().toLowerCase();
  if (wanted === "server") return { provider: "server", fallback: false, serverUrl };
  if (wanted === "deepgram") return { provider: "deepgram", fallback: false, serverUrl };
  if (wanted === "openrouter" || (!wanted && !env.GROQ_API_KEY?.trim() && env.TRANSCRIBE_API_KEY?.trim())) {
    return { provider: "openrouter", fallback: false, serverUrl };
  }
  if (!wanted && !env.GROQ_API_KEY?.trim() && env.DEEPGRAM_API_KEY?.trim()) {
    return { provider: "deepgram", fallback: false, serverUrl };
  }
  if (!env.GROQ_API_KEY?.trim()) return { provider: "server", fallback: true, serverUrl };
  return { provider: "groq", fallback: false, serverUrl };
}

export function transcriptionPlan(env: Env, fetcher: typeof fetch) {
  const { provider, fallback, serverUrl } = resolveProvider(env);
  const server = serverUrl ? serverAdapter(serverUrl, fetcher) : undefined;
  let primary: TranscriptionPort | undefined;
  if (provider === "server") {
    primary = server;
  } else if (provider === "deepgram") {
    const key = env.DEEPGRAM_API_KEY?.trim();
    primary = key ? deepgramAdapter(key, fetcher, { model: env.DEEPGRAM_MODEL, language: env.DEEPGRAM_LANGUAGE }) : undefined;
  } else {
    const key = (provider === "openrouter" ? env.TRANSCRIBE_API_KEY : env.GROQ_API_KEY)?.trim();
    primary = key ? whisperAdapter(provider, key, fetcher) : undefined;
  }
  return { primary, backup: provider === "server" ? undefined : server, provider, fallback };
}

export async function transcribe(input: TranscriptionInput, primary: TranscriptionPort, backup?: TranscriptionPort) {
  let adapter = primary;
  for (;;) {
    try {
      return { provider: adapter.provider, data: await adapter.transcribe(input) };
    } catch (cause) {
      const error = cause instanceof TranscriptionError ? cause : new TranscriptionError(502);
      if (adapter === primary && backup && !input.signal.aborted && (error.status === 429 || error.status >= 500)) {
        adapter = backup;
        continue;
      }
      return { provider: adapter.provider, error };
    }
  }
}
