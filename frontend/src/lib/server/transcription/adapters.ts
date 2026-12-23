import "server-only";
import { TranscriptionError, type TranscriptionPort, type Transcript } from "./port";

export const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const GROQ_MODEL = "whisper-large-v3-turbo";
export const GROQ_RETRY_MODEL = "whisper-large-v3";
export const OPENROUTER_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
export const OPENROUTER_MODEL = "openai/whisper-large-v3-turbo";
export const DEEPGRAM_URL = "https://api.deepgram.com/v1/listen";
export const DEEPGRAM_MODEL = "nova-3";
export const DEEPGRAM_LANGUAGE = "id";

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

async function decodeDeepgram(response: Response): Promise<Transcript> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new TranscriptionError(response.status, response.headers.get("retry-after"));
  }
  const data = await response.json().catch(() => null);
  const alt = data?.results?.channels?.[0]?.alternatives?.[0];
  if (typeof alt?.transcript !== "string") {
    throw new TranscriptionError(502);
  }
  return { text: alt.transcript };
}

/** Extracts concise menu/domain keyterms from the Whisper-style prompt for Deepgram Nova-3. */
export function extractDeepgramKeyterms(prompt: string, maxTerms = 50): string[] {
  const cleaned = prompt
    .replace(/^(?:menu warung|warung makan)\s*:\s*/i, "")
    .trim();
  if (!cleaned) return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of cleaned.split(/[,;\n.]+/)) {
    const term = part.replace(/\s+/g, " ").trim();
    if (!term || term.length < 2 || term.length > 40) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length >= maxTerms) break;
  }
  return terms;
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

export interface DeepgramOptions {
  model?: string;
  language?: string;
}

export function deepgramAdapter(key: string, fetcher: typeof fetch, options: DeepgramOptions = {}): TranscriptionPort {
  const model = options.model?.trim() || DEEPGRAM_MODEL;
  const language = options.language?.trim() || DEEPGRAM_LANGUAGE;
  return {
    provider: "deepgram",
    async transcribe({ audio, prompt, signal }) {
      const url = new URL(DEEPGRAM_URL);
      url.searchParams.set("model", model);
      url.searchParams.set("language", language);
      url.searchParams.set("smart_format", "true");
      url.searchParams.set("punctuate", "true");
      if (model.startsWith("nova-3")) {
        for (const term of extractDeepgramKeyterms(prompt || GROQ_PROMPT)) {
          url.searchParams.append("keyterm", term);
        }
      }
      return decodeDeepgram(await fetcher(url.toString(), {
        method: "POST",
        body: audio,
        redirect: "error",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": audio.type || "audio/wav",
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      }));
    },
  };
}

export function serverAdapter(url: string, fetcher: typeof fetch, token?: string): TranscriptionPort {
  return {
    provider: "server",
    async transcribe({ audio, name, prompt, signal }) {
      const body = new FormData();
      body.append("audio", audio, name);
      if (prompt) body.append("prompt", prompt);
      return decode(await fetcher(url, {
        method: "POST", body, redirect: token ? "error" : undefined,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      }));
    },
  };
}
