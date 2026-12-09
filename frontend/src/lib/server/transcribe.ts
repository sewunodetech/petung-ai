import "server-only";
import { redactPii } from "../redact";
import { ApiError, readBytes } from "./http";

type Env = Record<string, string | undefined>;
export type TranscribeProvider = "groq" | "server";

export const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const GROQ_MODEL = "whisper-large-v3-turbo";
const MAX_AUDIO = 8 * 1024 * 1024;
/** Vocabulary hint for Whisper (nouns only — never include example numbers so Whisper cannot echo phantom orders during music). */
export const GROQ_PROMPT = "Warung makan: nasi putih, rendang, ayam pop, ayam gulai, ayam bakar, "
  + "dendeng balado, gulai tunjang, gulai ikan tongkol, gulai nangka, telur balado, telur dadar, perkedel, "
  + "daun singkong, kerupuk kulit, kuah gulai, es teh, teh hangat, teh tawar, es jeruk, air mineral.";

/** Phrases Whisper invents on silence, music, noise or prompt echoes. */
const HALLUCINATIONS = [
  /^terima ?kasih( banyak)?( (sudah|telah|udah) (menonton|nonton|menyaksikan))?( (video|vidio) ini)?$/,
  /^(sampai jumpa|sampai bertemu)( (lagi|di video berikutnya|di video selanjutnya))?$/,
  /^(jangan lupa )?(like|subscribe|share)( (dan|and|,) (like|subscribe|share|comment))*( (ya|channel ini))?$/,
  /^(thank you|thanks)( (for watching|so much))?$/,
  /^(you|bye|ya|oke|ok|hmm+|mm+|ah+|eh+)$/,
  /^(sub(title|judul)|terjemah(an)?|translated|subtitle(s)? by|diterjemahkan).*/,
  /amara\.org|untertitel|by bwd6|zeroman|indosub/,
  /^(musik|music|lagu|instrumental|applause|tepuk tangan|tertawa|laughter)$/,
  /^(catatan (warung|penjualan)|warung makan|angka siji loro)/,
];

function normalized(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s.]/gu, " ").replace(/[.\s]+/g, " ").trim();
}

export function isHallucination(text: string) {
  const n = normalized(text);
  return !n || HALLUCINATIONS.some((re) => re.test(n));
}

/** Collapses a whole-clip repetition ("nasi 2 rendang 1 nasi 2 rendang 1") that Whisper sometimes loops into.
 * Short 2-3 word double-calls ("es teh satu es teh satu") are kept intact unless repeated 3+ times. */
export function collapseRepeats(text: string) {
  const words = text.trim().split(/\s+/);
  for (let size = 2; size <= words.length / 2; size++) {
    if (words.length % size) continue;
    const repeats = words.length / size;
    if (repeats < 3 && size < 4) continue;
    const unit = words.slice(0, size).map((w) => normalized(w));
    const repeated = words.every((w, i) => normalized(w) === unit[i % size]);
    if (repeated) return words.slice(0, size).join(" ").replace(/[,;]$/, "");
  }
  return text.trim();
}

/** Drops hallucinated sentences, music tags, and loops while keeping real speech intact. */
export function cleanTranscript(raw: string) {
  const withoutMusicTags = raw
    .replace(/[♪♫♬]+/g, " ")
    .replace(/\[(?:musik|music|lagu|applause|laughter|tepuk tangan|suara bising|noise)\]/gi, " ")
    .replace(/\((?:musik|music|lagu|instrumental)\)/gi, " ")
    .trim();
  const sentences = withoutMusicTags.match(/[^.!?]+[.!?]*/g) ?? [];
  const kept: string[] = [];
  let consecutiveSame = 1;
  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s || isHallucination(s)) continue;
    const norm = normalized(s);
    const prevNorm = kept.length ? normalized(kept[kept.length - 1]) : "";
    if (kept.length && prevNorm === norm) {
      consecutiveSame++;
      const wordCount = norm.split(" ").filter(Boolean).length;
      if (wordCount >= 4 || consecutiveSame >= 3) continue;
    } else {
      consecutiveSame = 1;
    }
    kept.push(s);
  }
  return collapseRepeats(kept.join(" "));
}

export interface WhisperSegment {
  text?: unknown;
  no_speech_prob?: unknown;
  avg_logprob?: unknown;
  compression_ratio?: unknown;
}

/**
 * Filters Groq Whisper `verbose_json` segments using acoustic confidence so
 * background music, TV noise, and hallucinated loops are rejected before LLM.
 */
export function filterVerboseSegments(segments: WhisperSegment[]): {
  text: string;
  droppedSegments: number;
  avgLogprob?: number;
  noSpeechProb?: number;
  lowConfidence: boolean;
} {
  const keptTexts: string[] = [];
  const logprobs: number[] = [];
  const noSpeechProbs: number[] = [];
  let droppedSegments = 0;

  for (const seg of segments) {
    const segText = typeof seg.text === "string" ? seg.text.trim() : "";
    if (!segText) continue;
    const noSpeech = typeof seg.no_speech_prob === "number" && Number.isFinite(seg.no_speech_prob) ? seg.no_speech_prob : 0;
    const logprob = typeof seg.avg_logprob === "number" && Number.isFinite(seg.avg_logprob) ? seg.avg_logprob : 0;
    const comp = typeof seg.compression_ratio === "number" && Number.isFinite(seg.compression_ratio) ? seg.compression_ratio : 1;

    // Reject clear music / silence / noise hallucinations & rhythm loops
    if (noSpeech >= 0.6 || logprob < -1.0 || comp > 2.4 || /[♪♫♬]/.test(segText)) {
      droppedSegments++;
      continue;
    }
    keptTexts.push(segText);
    if (typeof seg.avg_logprob === "number" && Number.isFinite(seg.avg_logprob)) logprobs.push(logprob);
    if (typeof seg.no_speech_prob === "number" && Number.isFinite(seg.no_speech_prob)) noSpeechProbs.push(noSpeech);
  }

  const avgLogprob = logprobs.length ? Math.round((logprobs.reduce((a, b) => a + b, 0) / logprobs.length) * 100) / 100 : undefined;
  const noSpeechProb = noSpeechProbs.length ? Math.round((Math.max(...noSpeechProbs)) * 100) / 100 : undefined;
  // Borderline acoustic confidence (heavy music/noise) flags the result for quick owner check.
  const lowConfidence = Boolean(
    (avgLogprob !== undefined && avgLogprob < -0.65)
    || (noSpeechProb !== undefined && noSpeechProb >= 0.42),
  );
  return { text: keptTexts.join(" "), droppedSegments, avgLogprob, noSpeechProb, lowConfidence };
}

function normalizeUrl(raw?: string) {
  const value = raw?.trim();
  if (!value) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, "")}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.pathname === "/" || parsed.pathname === "") {
      parsed.pathname = "/v1/transcribe";
      return parsed.toString();
    }
    return withScheme;
  } catch {
    return withScheme;
  }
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

let activeTranscribes = 0;

export async function handleTranscribe(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch) {
  if (activeTranscribes >= 16) {
    return json({ error: "Antrean transkripsi penuh, coba lagi sebentar." }, 503, { "Retry-After": "2" });
  }
  const origin = req.headers.get("origin");
  if (origin) {
    let reqOrigin = "";
    try { reqOrigin = new URL(req.url).origin; } catch {}
    if (reqOrigin && origin !== reqOrigin) {
      return json({ error: "Origin tidak diizinkan." }, 403);
    }
  }
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "same-site" && secFetchSite !== "none") {
    return json({ error: "Permintaan lintas situs tidak diizinkan." }, 403);
  }
  activeTranscribes++;
  try {
    const { provider, fallback, serverUrl } = resolveProvider(env);
    let form: FormData;
    try {
      const bytes = await readBytes(req.body, MAX_AUDIO + 64 * 1024);
      form = await new Response(bytes, { headers: { "Content-Type": req.headers.get("Content-Type") ?? "" } }).formData();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 413) {
        return json({ error: "Audio maksimal 8 MiB." }, 413);
      }
      return json({ error: "Kirim multipart/form-data dengan field audio." }, 400);
    }
    const audio = form.get("audio");
    if (!(audio instanceof Blob) || !audio.size) return json({ error: "Field audio wajib diisi." }, 400);
    if (audio.size > MAX_AUDIO) return json({ error: "Audio maksimal 8 MiB." }, 413);
    const rawPrompt = form.get("prompt");
    const customPrompt = typeof rawPrompt === "string" ? rawPrompt.replace(/[\r\n\t]+/g, " ").trim().slice(0, 600) : "";
    const name = audio instanceof File && audio.name ? audio.name : "audio.webm";
    const started = Date.now();
    const callGroq = () => {
      const upstream = new FormData();
      upstream.append("file", audio, name);
      upstream.append("model", GROQ_MODEL);
      upstream.append("language", "id");
      upstream.append("response_format", "verbose_json");
      upstream.append("temperature", "0");
      upstream.append("prompt", customPrompt || GROQ_PROMPT);
      return fetcher(GROQ_URL, {
        method: "POST", body: upstream, headers: { Authorization: `Bearer ${env.GROQ_API_KEY!.trim()}` },
        signal: AbortSignal.timeout(60_000),
      });
    };
    const callServer = () => {
      const body = new FormData();
      body.append("audio", audio, name);
      if (customPrompt) body.append("prompt", customPrompt);
      return fetcher(serverUrl, { method: "POST", body, signal: AbortSignal.timeout(120_000) });
    };

    let usedProvider: TranscribeProvider = provider;
    let usedFallback = fallback;
    let res: Response;
    try {
      if (provider === "groq") {
        try {
          res = await callGroq();
          if (!res.ok && serverUrl && (res.status === 429 || res.status >= 500)) {
            await res.body?.cancel().catch(() => undefined);
            usedProvider = "server";
            usedFallback = true;
            res = await callServer();
          }
        } catch (groqError) {
          if (!serverUrl) throw groqError;
          usedProvider = "server";
          usedFallback = true;
          res = await callServer();
        }
      } else {
        if (!serverUrl) return json({ error: "Server transkripsi belum dikonfigurasi. Pakai ketik manual.", provider }, 503);
        res = await callServer();
      }
    } catch (cause) {
      return json({ error: `Transkripsi tidak terhubung (${usedProvider}): ${(cause as Error).message}`, provider: usedProvider }, 502, { "X-Transcribe-Provider": usedProvider });
    }
    if (!res.ok) return upstreamFailure(usedProvider, res, await res.text().catch(() => ""));
    const data = await res.json().catch(() => null) as { text?: unknown; segments?: WhisperSegment[] } | null;
    const raw = typeof data?.text === "string" ? data.text.trim() : "";
    const segStats = Array.isArray(data?.segments) && data.segments.length ? filterVerboseSegments(data.segments) : null;
    const sourceText = segStats ? segStats.text : raw;
    const text = cleanTranscript(redactPii(sourceText));
    return json({
      text,
      ...(raw && !text ? { dropped: redactPii(raw).slice(0, 200) } : {}),
      ...(segStats?.lowConfidence ? { lowConfidence: true } : {}),
      ...(segStats?.avgLogprob !== undefined ? { avgLogprob: segStats.avgLogprob } : {}),
      ...(segStats?.noSpeechProb !== undefined ? { noSpeechProb: segStats.noSpeechProb } : {}),
      ...(segStats?.droppedSegments ? { droppedSegments: segStats.droppedSegments } : {}),
      language: "id-ID",
      provider: usedProvider,
      fallback: usedFallback,
      upstreamMs: Date.now() - started,
    }, 200, { "X-Transcribe-Provider": usedProvider });
  } finally {
    activeTranscribes--;
  }
}
