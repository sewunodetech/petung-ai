import "server-only";

type Env = Record<string, string | undefined>;
export type TranscribeProvider = "groq" | "server";

export const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const GROQ_MODEL = "whisper-large-v3-turbo";
const MAX_AUDIO = 8 * 1024 * 1024;
/** Vocabulary hint for Whisper (max ~224 tokens): warung menu words and number style. */
export const GROQ_PROMPT = "Catatan penjualan warung makan Padang: nasi, nasi putih, rendang, ayam pop, ayam gulai, ayam bakar, "
  + "dendeng balado, gulai tunjang, gulai ikan tongkol, gulai nangka, telur balado, telur dadar, perkedel, "
  + "daun singkong, kerupuk kulit, kuah gulai, es teh, teh hangat, teh tawar, es jeruk, air mineral. Nasi 2, rendang 1.";

/** Phrases Whisper invents on silence, noise or very short clips (YouTube subtitle credits etc.). */
const HALLUCINATIONS = [
  /^terima ?kasih( banyak)?( (sudah|telah|udah) (menonton|nonton|menyaksikan))?( (video|vidio) ini)?$/,
  /^(sampai jumpa|sampai bertemu)( (lagi|di video berikutnya|di video selanjutnya))?$/,
  /^(jangan lupa )?(like|subscribe|share)( (dan|and|,) (like|subscribe|share|comment))*( (ya|channel ini))?$/,
  /^(thank you|thanks)( (for watching|so much))?$/,
  /^(you|bye|ya|oke|ok|hmm+|mm+|ah+|eh+)$/,
  /^(sub(title|judul)|terjemah(an)?|translated|subtitle(s)? by|diterjemahkan).*/,
  /amara\.org|untertitel|by bwd6|zeroman|indosub/,
];

function normalized(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s.]/gu, " ").replace(/[.\s]+/g, " ").trim();
}

export function isHallucination(text: string) {
  const n = normalized(text);
  return !n || HALLUCINATIONS.some((re) => re.test(n));
}

/** Collapses a whole-clip repetition ("nasi 2 rendang 1 nasi 2 rendang 1") that Whisper sometimes loops into. */
export function collapseRepeats(text: string) {
  const words = text.trim().split(/\s+/);
  for (let size = 2; size <= words.length / 2; size++) {
    if (words.length % size) continue;
    const unit = words.slice(0, size).map((w) => normalized(w));
    const repeated = words.every((w, i) => normalized(w) === unit[i % size]);
    if (repeated) return words.slice(0, size).join(" ").replace(/[,;]$/, "");
  }
  return text.trim();
}

/** Drops hallucinated sentences and loops while keeping real speech intact. */
export function cleanTranscript(raw: string) {
  const sentences = raw.trim().match(/[^.!?]+[.!?]*/g) ?? [];
  const kept: string[] = [];
  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s || isHallucination(s)) continue;
    if (kept.length && normalized(kept[kept.length - 1]) === normalized(s)) continue;
    kept.push(s);
  }
  return collapseRepeats(kept.join(" "));
}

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
      upstream.append("prompt", GROQ_PROMPT);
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
  const raw = typeof data?.text === "string" ? data.text.trim() : "";
  const text = cleanTranscript(raw);
  return json({ text, ...(raw && !text ? { dropped: raw.slice(0, 200) } : {}), language: "id-ID", provider, fallback, upstreamMs: Date.now() - started }, 200, { "X-Transcribe-Provider": provider });
}
