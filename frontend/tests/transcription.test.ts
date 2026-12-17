import assert from "node:assert/strict";
import test from "node:test";
import { filterVerboseSegments, handleTranscribe, resolveProvider } from "../src/lib/server/transcribe";
import { OPENROUTER_URL } from "../src/lib/server/transcription/adapters";
import { buildWhisperPrompt, SEED_MENU } from "../src/lib/menu";
import { reviewMenuSpeech } from "../src/lib/voice-menu";

test("hands-free suggests unique active dishes while preserving quantities and payment", () => {
  const corrected = reviewMenuSpeech("Nasi 2 tel uda satu ester dua bayar QRIS", SEED_MENU);
  assert.equal(corrected.text, "Nasi 2 Telur Dadar satu Es Teh dua bayar QRIS");
  assert.match(corrected.notice!, /tel uda/);
  for (const phrase of ["telur balado", "telur", "tel udah", "Bu Ester dua", "telur dadar batal"]) {
    assert.deepEqual(reviewMenuSpeech(phrase, SEED_MENU), { text: phrase, notice: null });
  }
  const egg = SEED_MENU.find(item => item.id === "telur-dadar")!;
  for (const catalog of [[{ ...egg, active: false }], [egg, { ...egg, id: "other" }],
    [egg, { ...egg, id: "other", name: "Lain", aliases: ["Tel Uda"] }]]) {
    assert.equal(reviewMenuSpeech("tel uda", catalog).notice, null);
  }
});

test("vocabulary includes active aliases and protects against the model echoing the hint", async () => {
  const hint = buildWhisperPrompt([...SEED_MENU, { ...SEED_MENU[0], name: "Arsip", active: false }]);
  assert.match(hint, /telor dadar/i);
  assert.match(hint, /QRIS/);
  assert.doesNotMatch(hint, /Arsip/);
  assert.ok(hint.length <= 580);
  const body = await request().formData();
  body.set("prompt", hint);
  const res = await handleTranscribe(new Request("http://localhost/api/v1/transcribe", { method: "POST", body }), env,
    async () => Response.json({ text: hint }));
  assert.equal((await res.json()).text, "");
});

test("retain plausible speech with noise for review but discard unsupported silence", () => {
  for (const segment of [{ text: "♪ telur dadar satu" }, { text: "telur dadar satu", no_speech_prob: 0.62, avg_logprob: -0.35 }]) {
    const result = filterVerboseSegments([segment]);
    assert.equal(result.text, "telur dadar satu");
    assert.equal(result.lowConfidence, true);
  }
  assert.equal(filterVerboseSegments([{ text: "telur dadar", no_speech_prob: 0.8, avg_logprob: -1.2 }]).text, "");
});

function request() {
  const body = new FormData();
  body.append("audio", new Blob(["recording"], { type: "audio/wav" }), "clip.wav");
  body.append("prompt", "rendang\nes teh");
  return new Request("http://localhost/api/v1/transcribe", { method: "POST", body });
}

const env = { TRANSCRIBE_API_KEY: "test-only" };

test("OpenRouter uses the server key and Whisper multipart contract; confidence filtering stays active", async () => {
  const res = await handleTranscribe(request(), env, async (url, init) => {
    assert.equal(url, OPENROUTER_URL);
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only");
    const body = init?.body as FormData;
    assert.equal((body.get("file") as File).name, "clip.wav");
    assert.equal(body.get("model"), "openai/whisper-large-v3-turbo");
    assert.equal(body.get("language"), "id");
    assert.deepEqual(JSON.parse(String(body.get("provider"))), { options: { groq: { prompt: "rendang es teh" } } });
    assert.equal(body.get("response_format"), "verbose_json");
    return Response.json({ text: "musik dua", segments: [
      { text: "musik", no_speech_prob: 0.8 }, { text: "dua", avg_logprob: -0.7 },
    ] });
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Transcribe-Provider"), "openrouter");
  const body = await res.json();
  assert.equal(body.text, "dua");
  assert.equal(body.fallback, false);
  assert.equal(body.droppedSegments, 1);
  assert.equal(body.lowConfidence, true);
});

test("explicit provider wins; missing OpenRouter key fails without sending audio", async () => {
  const both = { ...env, GROQ_API_KEY: "other" };
  assert.equal(resolveProvider(both).provider, "groq");
  assert.equal(resolveProvider({ ...both, TRANSCRIBE_PROVIDER: "openrouter" }).provider, "openrouter");
  let calls = 0;
  const res = await handleTranscribe(request(), { TRANSCRIBE_PROVIDER: "openrouter", GROQ_API_KEY: "other" }, async () => {
    calls++;
    return Response.json({ text: "" });
  });
  assert.equal(res.status, 503);
  assert.equal(calls, 0);
});

test("Go fallback receives audio and prompt without credentials on transient failure", async () => {
  const urls: string[] = [];
  const res = await handleTranscribe(request(), { ...env, TRANSCRIBE_SERVER_URL: "http://localhost:8080" }, async (url, init) => {
    urls.push(String(url));
    if (urls.length === 1) return new Response(null, { status: 429 });
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    assert.deepEqual([...((init?.body as FormData).keys())], ["audio", "prompt"]);
    return Response.json({ text: "rendang" });
  });
  assert.deepEqual(urls, [OPENROUTER_URL, "http://localhost:8080/v1/transcribe"]);
  const body = await res.json();
  assert.equal(body.provider, "server");
  assert.equal(body.fallback, true);
});

test("public OpenRouter URL is never reused as Go fallback; rate limit passes through", async () => {
  let calls = 0;
  const res = await handleTranscribe(request(), { ...env, NEXT_PUBLIC_TRANSCRIBE_URL: OPENROUTER_URL }, async () => {
    calls++;
    return new Response(null, { status: 429, headers: { "Retry-After": "3" } });
  });
  assert.equal(calls, 1);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "3");
});

test("auth errors never leak upstream details or trigger Go fallback", async () => {
  let calls = 0;
  const res = await handleTranscribe(request(), { ...env, TRANSCRIBE_SERVER_URL: "go.example" }, async () => {
    calls++;
    return new Response("sensitive provider message", { status: 401 });
  });
  assert.equal(calls, 1);
  assert.equal(res.status, 502);
  assert.doesNotMatch(await res.text(), /sensitive/);
});

test("a missing quantity flags the surviving menu text for owner review", () => {
  const filtered = filterVerboseSegments([{ text: "nasi rendang" }, { text: "dua", no_speech_prob: 0.61 }]);
  assert.equal(filtered.text, "nasi rendang");
  assert.equal(filtered.lowConfidence, true);
});

test("only unambiguous chatter and noise can be ignored, never a rejected quantity", async () => {
  for (const text of ["Terima kasih.", "Oke!", "[Musik]", "♪", "[noise]"]) {
    const res = await handleTranscribe(request(), env, async () => Response.json({ text }));
    const data = await res.json();
    assert.equal(data.text, "", text);
    assert.equal(data.ignored, true, text);
  }
  for (const text of ["", "tiga", "♪ nasi dua", "eh"]) {
    const res = await handleTranscribe(request(), env, async () => Response.json({ text, segments: [{ text, no_speech_prob: 0.9 }] }));
    assert.equal((await res.json()).ignored, undefined, text);
  }
});
