import { S3Client, type PutObjectCommand } from "@aws-sdk/client-s3";
import { strFromU8, unzipSync } from "fflate";
import assert from "node:assert/strict";
import test from "node:test";
import { datasetTarget } from "../src/lib/server/stt-audio-dataset";
import { filterVerboseSegments, handleTranscribe, resolveProvider } from "../src/lib/server/transcribe";
import { DEEPGRAM_URL, extractDeepgramKeyterms, OPENROUTER_URL } from "../src/lib/server/transcription/adapters";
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
  assert.equal(resolveProvider({ ...both, TRANSCRIBE_PROVIDER: "deepgram" }).provider, "deepgram");
  assert.equal(resolveProvider({ DEEPGRAM_API_KEY: "dg-only" }).provider, "deepgram");
  let calls = 0;
  const res = await handleTranscribe(request(), { TRANSCRIBE_PROVIDER: "openrouter", GROQ_API_KEY: "other" }, async () => {
    calls++;
    return Response.json({ text: "" });
  });
  assert.equal(res.status, 503);
  assert.equal(calls, 0);
});

test("Deepgram Nova-3 sends raw audio, Token auth, and repeated keyterm params", async () => {
  assert.deepEqual(
    extractDeepgramKeyterms("Menu warung: nasi putih, rendang, Rendang, es teh."),
    ["nasi putih", "rendang", "es teh"],
  );
  const bodyForm = new FormData();
  bodyForm.append("audio", new Blob(["recording"], { type: "audio/wav" }), "clip.wav");
  bodyForm.append("prompt", "Menu warung: nasi putih, rendang, es teh");
  bodyForm.append("includeRaw", "1");
  const req = new Request("http://localhost/api/v1/transcribe", { method: "POST", body: bodyForm });

  const res = await handleTranscribe(
    req,
    { TRANSCRIBE_PROVIDER: "deepgram", DEEPGRAM_API_KEY: "dg-secret" },
    async (url, init) => {
      const parsed = new URL(String(url));
      assert.equal(`${parsed.origin}${parsed.pathname}`, DEEPGRAM_URL);
      assert.equal(parsed.searchParams.get("model"), "nova-3");
      assert.equal(parsed.searchParams.get("language"), "id");
      assert.equal(parsed.searchParams.get("smart_format"), "true");
      assert.equal(parsed.searchParams.get("punctuate"), "true");
      assert.deepEqual(parsed.searchParams.getAll("keyterm"), ["nasi putih", "rendang", "es teh"]);
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("Authorization"), "Token dg-secret");
      assert.equal(headers.get("Content-Type"), "audio/wav");
      assert.ok(init?.body instanceof Blob);
      return Response.json({
        results: {
          channels: [{ alternatives: [{ transcript: "Nasi putih dua, es teh satu.", confidence: 0.97 }] }],
        },
      });
    },
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Transcribe-Provider"), "deepgram");
  const data = await res.json();
  assert.equal(data.text, "Nasi putih dua, es teh satu.");
  assert.equal(data.provider, "deepgram");
  assert.equal(data.model, "nova-3");
  assert.equal(data.fallback, false);
});

test("missing Deepgram key fails with 503 without sending audio", async () => {
  let calls = 0;
  const res = await handleTranscribe(request(), { TRANSCRIBE_PROVIDER: "deepgram", GROQ_API_KEY: "other" }, async () => {
    calls++;
    return Response.json({});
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

const chain = {
  GROQ_API_KEY: "groq-test", DEEPGRAM_API_KEY: "dg-test",
  TRANSCRIBE_SERVER_URL: "https://custom.invalid/v1/transcribe",
};

test("Groq rate limit and Deepgram outage forward the same audio to the custom server", async () => {
  const hosts: string[] = [];
  const clips: string[] = [];
  const auth: (string | null)[] = [];
  const res = await handleTranscribe(request(), chain, async (url, init) => {
    hosts.push(new URL(String(url)).host);
    auth.push(new Headers(init?.headers).get("authorization"));
    const audio = init?.body instanceof FormData ? (init.body.get("file") ?? init.body.get("audio")) : init?.body;
    clips.push(await (audio as Blob).text());
    if (hosts.length < 3) return new Response(null, { status: hosts.length === 1 ? 429 : 503 });
    return Response.json({ text: "dua rendang" });
  });
  assert.deepEqual(hosts, ["api.groq.com", "api.deepgram.com", "custom.invalid"]);
  assert.deepEqual(auth, ["Bearer groq-test", "Token dg-test", null]);
  assert.deepEqual(clips, Array(3).fill("recording"));
  const body = await res.json();
  assert.equal(body.provider, "server");
  assert.equal(body.fallback, true);
});

test("Groq network failure stops at successful Deepgram, including with explicit Groq", async () => {
  const hosts: string[] = [];
  const res = await handleTranscribe(request(), { ...chain, TRANSCRIBE_PROVIDER: "groq" }, async url => {
    hosts.push(new URL(String(url)).host);
    if (hosts.length === 1) throw new TypeError("network");
    return Response.json({ results: { channels: [{ alternatives: [{ transcript: "dua rendang" }] }] } });
  });
  assert.deepEqual(hosts, ["api.groq.com", "api.deepgram.com"]);
  const body = await res.json();
  assert.equal(body.provider, "deepgram");
  assert.equal(body.fallback, true);
  assert.equal(body.text, "dua rendang");
});

test("Groq retries non-Latin speech with large-v3 before using another provider", async () => {
  const models: FormDataEntryValue[] = [];
  const res = await handleTranscribe(request(), chain, async (_, init) => {
    models.push((init?.body as FormData).get("model")!);
    return Response.json({ text: models.length === 1 ? "你好" : "dua rendang" });
  });
  assert.deepEqual(models, ["whisper-large-v3-turbo", "whisper-large-v3"]);
  const body = await res.json();
  assert.equal(body.provider, "groq");
  assert.equal(body.fallback, false);
  assert.equal(body.text, "dua rendang");
});

const r2Endpoint = `https://${"a".repeat(32)}.r2.cloudflarestorage.com`;
const datasetEnv = {
  ...chain, AUDIO_ARCHIVE_URL: `${r2Endpoint.replace("https://", "https://mock-id:mock%2Fsecret@")}/dataset-bucket`,
};

test("dataset config accepts only private R2 S3 endpoints and separates credentials from the endpoint", () => {
  assert.deepEqual(datasetTarget(datasetEnv), {
    endpoint: r2Endpoint, bucket: "dataset-bucket",
    credentials: { accessKeyId: "mock-id", secretAccessKey: "mock/secret" },
  });
  for (const AUDIO_ARCHIVE_URL of [
    "https://id:secret@custom.invalid/dataset-bucket",
    `${r2Endpoint}/dataset-bucket`,
    `${datasetEnv.AUDIO_ARCHIVE_URL}/extra`,
    `${datasetEnv.AUDIO_ARCHIVE_URL}?debug=1`,
  ]) assert.equal(datasetTarget({ AUDIO_ARCHIVE_URL }), undefined);
});

test("opted-in clips are scheduled as a single conditional R2 upload after transcribing", async t => {
  const id = "a".repeat(32);
  const tasks: Array<() => Promise<void>> = [];
  const calls: string[] = [];

  const send = t.mock.method(S3Client.prototype, "send", async () => ({}));
  const fetcher: typeof fetch = async url => {
    calls.push(new URL(String(url)).host);
    return Response.json({ text: "dua rendang" });
  };
  async function optedIn() {
    const original = request();
    const form = await original.formData();
    form.set("datasetClipId", id);
    return new Request(original.url, { method: "POST", body: form });
  }

  await handleTranscribe(request(), datasetEnv, fetcher, task => tasks.push(task));
  await handleTranscribe(await optedIn(), datasetEnv, fetcher);
  await handleTranscribe(await optedIn(), chain, fetcher, task => tasks.push(task));
  assert.equal(tasks.length, 0);
  const res = await handleTranscribe(await optedIn(), datasetEnv, fetcher, task => tasks.push(task));
  assert.equal((await res.json()).text, "dua rendang");
  assert.equal(tasks.length, 1);
  assert.deepEqual(calls, Array(4).fill("api.groq.com"));
  assert.equal(send.mock.callCount(), 0);

  await tasks[0]();
  assert.equal(send.mock.callCount(), 1);
  const [command] = send.mock.calls[0].arguments as unknown as [PutObjectCommand];
  const { Body, ...object } = command.input;
  assert.deepEqual(object, {
    Bucket: "dataset-bucket", Key: `stt-audio-dataset/${id}.zip`, ContentType: "application/zip", IfNoneMatch: "*",
  });
  const files = unzipSync(Body as Uint8Array);
  const { capturedAt, ...metadata } = JSON.parse(strFromU8(files["metadata.json"]));
  assert.ok(Number.isFinite(Date.parse(capturedAt)));
  assert.equal(strFromU8(files["audio.wav"]), "recording");
  assert.deepEqual(metadata, {
    schemaVersion: 1, id, provider: "groq", model: "whisper-large-v3-turbo",
    hypothesis: "dua rendang", language: "id", audio: "audio.wav", audioBytes: 9,
  });
});
