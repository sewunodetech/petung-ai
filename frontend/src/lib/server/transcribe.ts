import "server-only";
import { redactPii } from "../redact";
import { ApiError, readBytes } from "./http";
import { datasetTarget, uploadDatasetClip } from "./stt-audio-dataset";

import type { Env, TranscribeProvider, TranscriptionError, WhisperSegment } from "./transcription/port";
import { transcribe, transcriptionPlan } from "./transcription/service";
import { DEEPGRAM_MODEL, GROQ_MODEL, OPENROUTER_MODEL } from "./transcription/adapters";

export { DEEPGRAM_LANGUAGE, DEEPGRAM_MODEL, DEEPGRAM_URL, GROQ_MODEL, GROQ_PROMPT, GROQ_URL } from "./transcription/adapters";
export { resolveProvider } from "./transcription/service";
export type { TranscribeProvider, WhisperSegment } from "./transcription/port";

const MAX_AUDIO = 8 * 1024 * 1024;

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

/** Detects non-Latin script characters (CJK, Korean, Cyrillic, Arabic, Thai, etc.) that Whisper turbo occasionally drifts into. */
export function hasNonLatinScript(text: string) {
  return /(?=\p{L})(?!\p{Script=Latin})./u.test(text);
}

function normalized(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s.]/gu, " ").replace(/[.\s]+/g, " ").trim();
}

export function isHallucination(text: string) {
  const n = normalized(text);
  return !n || HALLUCINATIONS.some((re) => re.test(n));
}

/** Only explicitly identifiable non-order audio can be skipped without review. */
function harmlessClip(value: string) {
  const text = value.trim();
  return /^[♪♫♬\s]+$/.test(text) ||
    /^(?:terima ?kasih(?: banyak)?|ya|oke|ok|thank you|thanks|musik|music|lagu|instrumental|applause|tepuk tangan|laughter|tertawa|noise|suara bising)$/.test(normalized(text));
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
    if (!s || isHallucination(s) || hasNonLatinScript(s)) continue;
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

/**
 * Filters Whisper `verbose_json` segments using acoustic confidence so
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
  let uncertainDrop = false;
  let uncertainSpeech = false;

  for (const seg of segments) {
    const segText = typeof seg.text === "string" ? seg.text.trim() : "";
    if (!segText) continue;
    const noSpeech = typeof seg.no_speech_prob === "number" && Number.isFinite(seg.no_speech_prob) ? seg.no_speech_prob : 0;
    const logprob = typeof seg.avg_logprob === "number" && Number.isFinite(seg.avg_logprob) ? seg.avg_logprob : 0;
    const comp = typeof seg.compression_ratio === "number" && Number.isFinite(seg.compression_ratio) ? seg.compression_ratio : 1;

    // Rescue borderline segments only with supporting acoustic evidence.
    const words = segText.replace(/[♪♫♬]+/g, " ").replace(/\s+/g, " ").trim();
    const supported = Number.isFinite(seg.avg_logprob) && logprob >= -0.65;
    if (!words || noSpeech >= 0.85 || (noSpeech >= 0.6 && !supported) || logprob < -1.0 || comp > 2.4) {
      droppedSegments++;
      if (!harmlessClip(segText)) uncertainDrop = true;
      continue;
    }
    if (/[♪♫♬]/.test(segText)) uncertainSpeech = true;
    keptTexts.push(words);
    if (typeof seg.avg_logprob === "number" && Number.isFinite(seg.avg_logprob)) logprobs.push(logprob);
    if (typeof seg.no_speech_prob === "number" && Number.isFinite(seg.no_speech_prob)) noSpeechProbs.push(noSpeech);
  }

  const avgLogprob = logprobs.length ? Math.round((logprobs.reduce((a, b) => a + b, 0) / logprobs.length) * 100) / 100 : undefined;
  const noSpeechProb = noSpeechProbs.length ? Math.round((Math.max(...noSpeechProbs)) * 100) / 100 : undefined;
  // Borderline acoustic confidence (heavy music/noise) flags the result for quick owner check.
  const lowConfidence = Boolean(
    uncertainSpeech || (uncertainDrop && keptTexts.length > 0)
    || (avgLogprob !== undefined && avgLogprob < -0.65)
    || (noSpeechProb !== undefined && noSpeechProb >= 0.42),
  );
  return { text: keptTexts.join(" "), droppedSegments, avgLogprob, noSpeechProb, lowConfidence };
}

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

function upstreamFailure(provider: TranscribeProvider, res: TranscriptionError) {
  const headers: Record<string, string> = { "X-Transcribe-Provider": provider };
  const retryAfter = res.retryAfter;
  if (retryAfter) headers["Retry-After"] = retryAfter;
  if (res.status === 429) return json({ error: "Batas transkripsi tercapai, coba lagi sebentar.", provider }, 429, headers);
  if (res.status === 503) return json({ error: "Server transkripsi sibuk.", provider }, 503, headers);
  return json({ error: `Transkripsi gagal (${provider} ${res.status})`, provider }, 502, headers);
}

let activeTranscribes = 0;

export async function handleTranscribe(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch,
  scheduleDataset?: (task: () => Promise<void>) => void) {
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
    const plan = transcriptionPlan(env, fetcher);
    if (!plan.primary) return json({ error: "Server transkripsi belum dikonfigurasi. Pakai ketik manual.", provider: plan.provider }, 503);
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(110_000)]);
    const input = { audio, name, prompt: customPrompt, signal };
    const result = await transcribe(input, plan.primary, plan.backups);
    if (result.error) return upstreamFailure(result.provider, result.error);
    let { data, provider: usedProvider } = result;

    let raw = data.text.trim();
    let retriedModel: string | undefined;
    // Hybrid auto-retry: if fast turbo model drifted into non-Latin script, immediately re-transcribe the same clip with large-v3.
    if (usedProvider === "groq" && plan.retry && !signal.aborted && raw && hasNonLatinScript(raw)) {
      const retryRes = await transcribe(input, plan.retry, plan.backups);
      if (!retryRes.error && retryRes.data) {
        data = retryRes.data;
        raw = data.text.trim();
        usedProvider = retryRes.provider;
        if (usedProvider === "groq") retriedModel = plan.retryModel;
      }
    }
    const segStats = Array.isArray(data?.segments) && data.segments.length ? filterVerboseSegments(data.segments) : null;
    const sourceText = segStats ? segStats.text : raw;
    const echo = /^menu warung:/i.test(customPrompt) && normalized(sourceText) === normalized(customPrompt);
    const text = echo ? "" : cleanTranscript(redactPii(sourceText));
    const snippets = [raw, ...(data.segments ?? []).map(s => typeof s.text === "string" ? s.text.trim() : "")].filter(Boolean);
    const ignored = !text && snippets.length > 0 && snippets.every(harmlessClip);
    const model = {
      groq: retriedModel || env.GROQ_MODEL?.trim() || GROQ_MODEL,
      deepgram: env.DEEPGRAM_MODEL?.trim() || DEEPGRAM_MODEL,
      openrouter: OPENROUTER_MODEL,
      server: undefined,
    }[usedProvider];
    const datasetId = form.get("datasetClipId");
    if (scheduleDataset && typeof datasetId === "string" && /^[0-9a-f]{32}$/.test(datasetId)) {
      const target = datasetTarget(env);
      if (target) {
        const clip = { id: datasetId, audio, provider: usedProvider, model, transcript: redactPii(raw) };
        scheduleDataset(() => uploadDatasetClip(target, clip));
      }
    }
    return json({
      text,
      ...(form.get("includeRaw") === "1" ? {
        raw: redactPii(raw).slice(0, 4000),
        model,
        ...(retriedModel ? { hybridRetried: true } : {}),
      } : {}),
      ...(ignored ? { ignored: true } : {}),
      ...(raw && !text ? { dropped: redactPii(raw).slice(0, 200) } : {}),
      ...(segStats?.lowConfidence ? { lowConfidence: true } : {}),
      ...(segStats?.avgLogprob !== undefined ? { avgLogprob: segStats.avgLogprob } : {}),
      ...(segStats?.noSpeechProb !== undefined ? { noSpeechProb: segStats.noSpeechProb } : {}),
      ...(segStats?.droppedSegments ? { droppedSegments: segStats.droppedSegments } : {}),
      language: "id-ID",
      provider: usedProvider,
      fallback: plan.fallback || usedProvider !== plan.provider,
      upstreamMs: Date.now() - started,
    }, 200, { "X-Transcribe-Provider": usedProvider });
  } finally {
    activeTranscribes--;
  }
}
