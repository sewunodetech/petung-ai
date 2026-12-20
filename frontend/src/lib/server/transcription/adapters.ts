import "server-only";
import { TranscriptionError, type TranscriptionPort, type Transcript } from "./port";

export const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const GROQ_MODEL = "whisper-large-v3-turbo";
export const GROQ_RETRY_MODEL = "whisper-large-v3";
export const OPENROUTER_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
export const OPENROUTER_MODEL = "openai/whisper-large-v3-turbo";

/** Nouns only to avoid phantom quantities on silent clips. */
export const GROQ_PROMPT = "Warung makan: nasi putih, rendang, ayam pop, ayam gulai, ayam bakar, "
  + "dendeng balado, gulai tunjang, gulai ikan tongkol, gulai nangka, telur balado, telur dadar, perkedel, "
  + "daun singkong, kerupuk kulit, kuah gulai, es teh, teh hangat, teh tawar, es jeruk, air mineral.";

// Never forward provider error bodies or credentials to the browser.
async function decode(response: Response): Promise<Transcript> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new TranscriptionError(response.status, response.headers.get("retry-after"));
  }
  const data = await response.json().catch(() => null);
  if (typeof data?.text !== "string" ||
      (data.segments != null && (!Array.isArray(data.segments) ||
        data.segments.some((s: unknown) => !s || typeof s !== "object")))) {
    throw new TranscriptionError(502);
  }
  return { text: data.text, segments: data.segments };
}

const whisperEndpoints = {
  groq: { url: GROQ_URL, model: GROQ_MODEL },
  openrouter: { url: OPENROUTER_URL, model: OPENROUTER_MODEL },
};

export function whisperAdapter(provider: keyof typeof whisperEndpoints, key: string, fetcher: typeof fetch, modelOverride?: string): TranscriptionPort {
  const { url, model: defaultModel } = whisperEndpoints[provider];
  const model = modelOverride?.trim() || defaultModel;
  return {
    provider,
    async transcribe({ audio, name, prompt, signal }) {
      const body = new FormData();
      body.append("file", audio, name);
      body.append("model", model);
      body.append("language", "id");
      body.append("response_format", "verbose_json");
      body.append("temperature", "0");
      const vocabulary = prompt || GROQ_PROMPT;
      if (provider === "openrouter") {
        body.append("provider", JSON.stringify({ options: { groq: { prompt: vocabulary } } }));
      } else {
        body.append("prompt", vocabulary);
      }
      return decode(await fetcher(url, {
        method: "POST", body, redirect: "error", headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      }));
    },
  };
}

export function serverAdapter(url: string, fetcher: typeof fetch): TranscriptionPort {
  return {
    provider: "server",
    async transcribe({ audio, name, prompt, signal }) {
      const body = new FormData();
      body.append("audio", audio, name);
      if (prompt) body.append("prompt", prompt);
      return decode(await fetcher(url, {
        method: "POST", body, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      }));
    },
  };
}
