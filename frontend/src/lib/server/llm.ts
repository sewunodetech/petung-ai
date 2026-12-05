import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError, object, readBytes } from "./http";

export interface Message { role: "system" | "user"; content: unknown }
interface Provider { url: string; model: string; key?: string; vision: boolean }

export function integerSetting(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new ApiError(503, `${name} tidak valid`);
  return value;
}

function providers(): Provider[] {
  return ["LLM", "LLM_FALLBACK"].flatMap((prefix) => {
    const url = process.env[`${prefix}_URL`];
    const model = process.env[`${prefix}_MODEL`];
    const key = process.env[`${prefix}_API_KEY`];
    if (!url && !model && !key) return [];
    if (!url || !model) throw new ApiError(503, `${prefix}_URL dan ${prefix}_MODEL wajib diisi bersama`);
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new ApiError(503, `${prefix}_URL tidak valid`); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new ApiError(503, `${prefix}_URL tidak valid`);
    return [{ url, model, key, vision: process.env[`${prefix}_VISION`] === "true" }];
  });
}

// Limits apply to each running Next.js instance. Waiting work shares its deadline.
let active = 0;
const waiters = new Set<() => void>();
async function acquire(signal: AbortSignal) {
  const limit = integerSetting("LLM_CONCURRENCY", 4, 1, 16);
  while (active >= limit) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => { waiters.delete(wake); signal.removeEventListener("abort", abort); };
      const wake = () => { cleanup(); resolve(); };
      const abort = () => { cleanup(); reject(signal.reason); };
      waiters.add(wake);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  signal.throwIfAborted();
  active++;
  return () => { active--; for (const wake of [...waiters]) wake(); };
}

function retryDelay(response: Response, attempt: number) {
  const value = response.headers.get("Retry-After");
  if (!value) return (attempt + 1) * 300;
  const numeric = Number(value);
  const ms = Number.isFinite(numeric) ? numeric * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : (attempt + 1) * 300;
}

function parseJsonObject(content: string): Record<string, unknown> {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return object(JSON.parse(candidate));
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return object(JSON.parse(candidate.slice(start, end + 1)));
    }
    throw new Error("respons JSON tidak valid");
  }
}

export async function complete<T>(messages: Message[], vision: boolean, requestSignal: AbortSignal, validate: (raw: Record<string, unknown>) => T): Promise<T> {
  const available = providers().filter((provider) => !vision || provider.vision);
  if (!available.length) throw new ApiError(503, "LLM/vision belum dikonfigurasi");
  const timeout = integerSetting("LLM_TIMEOUT_MS", 20000, 1, 120000);
  const retries = integerSetting("LLM_RETRIES", 1, 0, 2);
  const deadline = AbortSignal.timeout(available.length * (retries + 1) * timeout + 5000);
  const signal = AbortSignal.any([requestSignal, deadline]);
  let release: (() => void) | undefined;
  try {
    release = await acquire(signal);
    for (const provider of available) {
      for (let attempt = 0; attempt <= retries; attempt++) {
        signal.throwIfAborted();
        try {
          const response = await fetch(provider.url, {
            method: "POST", redirect: "error", cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
            headers: { "Content-Type": "application/json", ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}) },
            body: JSON.stringify({ model: provider.model, messages, temperature: 0, response_format: { type: "json_object" }, max_tokens: 2048 }),
          });
          if (!response.ok) {
            await response.body?.cancel();
            const wait = retryDelay(response, attempt);
            if ((response.status === 429 || response.status >= 500) && attempt < retries && wait <= 2000) {
              await delay(wait, undefined, { signal });
              continue;
            }
            break;
          }
          const raw = await readBytes(response.body, 256 * 1024);
          const completion = JSON.parse(new TextDecoder().decode(raw));
          const choice = completion?.choices?.[0];
          if (!choice || choice.finish_reason === "length" || typeof choice.message?.content !== "string") break;
          return validate(parseJsonObject(choice.message.content));
        } catch {
          // Transport errors and invalid output move directly to the next provider.
          signal.throwIfAborted();
          break;
        }
      }
    }
    throw new ApiError(502, "pemrosesan AI gagal; periksa konfigurasi provider");
  } catch (error) {
    if (deadline.aborted) throw new ApiError(504, "batas waktu pemrosesan terlewati");
    throw error;
  } finally {
    release?.();
  }
}
