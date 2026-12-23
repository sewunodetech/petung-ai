import "server-only";
import { deepgramAdapter, GROQ_MODEL, GROQ_RETRY_MODEL, serverAdapter, whisperAdapter } from "./adapters";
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
  if (wanted === "openrouter") return { provider: "openrouter", fallback: false, serverUrl };
  if (env.GROQ_API_KEY?.trim()) return { provider: "groq", fallback: false, serverUrl };
  if (env.DEEPGRAM_API_KEY?.trim()) return { provider: "deepgram", fallback: wanted === "groq", serverUrl };
  if (!wanted && env.TRANSCRIBE_API_KEY?.trim()) return { provider: "openrouter", fallback: false, serverUrl };
  return { provider: "server", fallback: true, serverUrl };
}

export function transcriptionPlan(env: Env, fetcher: typeof fetch) {
  const { provider, fallback, serverUrl } = resolveProvider(env);
  const groqKey = env.GROQ_API_KEY?.trim();
  const primaryModel = env.GROQ_MODEL?.trim() || GROQ_MODEL;
  const retryModel = env.GROQ_RETRY_MODEL?.trim() || GROQ_RETRY_MODEL;
  const retry = provider === "groq" && groqKey && env.GROQ_HYBRID_RETRY !== "0" && primaryModel !== retryModel
    ? whisperAdapter("groq", groqKey, fetcher, retryModel)
    : undefined;
  const deepgramKey = env.DEEPGRAM_API_KEY?.trim();
  const openrouterKey = env.TRANSCRIBE_API_KEY?.trim();
  const adapters = {
    groq: groqKey ? whisperAdapter("groq", groqKey, fetcher, primaryModel) : undefined,
    deepgram: deepgramKey ? deepgramAdapter(deepgramKey, fetcher, {
      model: env.DEEPGRAM_MODEL, language: env.DEEPGRAM_LANGUAGE,
    }) : undefined,
    openrouter: openrouterKey ? whisperAdapter("openrouter", openrouterKey, fetcher) : undefined,
    server: serverUrl ? serverAdapter(serverUrl, fetcher, env.TRANSCRIBE_SERVER_TOKEN?.trim()) : undefined,
  };
  const backups: TranscriptionPort[] = [];
  if (provider === "groq" && adapters.deepgram) backups.push(adapters.deepgram);
  if (provider !== "server" && adapters.server) backups.push(adapters.server);
  return { primary: adapters[provider], backups, retry, retryModel, provider, fallback };
}

export async function transcribe(input: TranscriptionInput, primary: TranscriptionPort, backups: TranscriptionPort[] = []) {
  let adapter = primary;
  for (let i = 0; ; i++) {
    const next = backups[i];
    try {
      // Reserve time for later providers within the browser's 120s request window.
      const signal = next ? AbortSignal.any([input.signal, AbortSignal.timeout(20_000)]) : input.signal;
      return { provider: adapter.provider, data: await adapter.transcribe({ ...input, signal }) };
    } catch (cause) {
      const error = cause instanceof TranscriptionError ? cause : new TranscriptionError(502);
      if (!next || input.signal.aborted || (error.status !== 429 && error.status < 500)) {
        return { provider: adapter.provider, error };
      }
      adapter = next;
    }
  }
}
