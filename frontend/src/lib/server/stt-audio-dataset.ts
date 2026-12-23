import "server-only";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { strToU8, zipSync } from "fflate";
import type { Env } from "./transcription/port";

export function datasetTarget(env: Env) {
  if (!env.AUDIO_ARCHIVE_URL) return;
  try {
    const url = new URL(env.AUDIO_ARCHIVE_URL);
    if (url.protocol !== "https:" || url.port || url.search || url.hash ||
      !/^[0-9a-f]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(url.hostname)) return;
    const bucket = /^\/([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\/?$/.exec(url.pathname)?.[1];
    const accessKeyId = decodeURIComponent(url.username);
    const secretAccessKey = decodeURIComponent(url.password);
    if (!bucket || !accessKeyId || !secretAccessKey || /\s/.test(accessKeyId + secretAccessKey)) return;
    return { endpoint: url.origin, bucket, credentials: { accessKeyId, secretAccessKey } };
  } catch { return; }
}

const extensions: ReadonlyMap<string, string> = new Map([
  ["audio/webm", "webm"], ["video/webm", "webm"], ["audio/ogg", "ogg"],
  ["audio/wav", "wav"], ["audio/x-wav", "wav"], ["audio/mp4", "m4a"],
  ["audio/mpeg", "mp3"], ["audio/flac", "flac"], ["audio/aac", "aac"],
]);

export async function uploadDatasetClip(target: NonNullable<ReturnType<typeof datasetTarget>>, clip: {
  id: string; audio: Blob; provider: string; model?: string; transcript: string;
}) {
  const client = new S3Client({
    endpoint: target.endpoint, credentials: target.credentials, region: "auto",
    forcePathStyle: true, maxAttempts: 1, requestChecksumCalculation: "WHEN_REQUIRED",
  });
  try {
    const mediaType = clip.audio.type.split(";", 1)[0].trim();
    const audio = `audio.${extensions.get(mediaType) ?? "bin"}`;
    const metadata = JSON.stringify({
      schemaVersion: 1,
      id: clip.id, provider: clip.provider, model: clip.model?.slice(0, 100),
      hypothesis: clip.transcript.slice(0, 1200), language: "id",
      audio, audioBytes: clip.audio.size, capturedAt: new Date().toISOString(),
    });
    const body = zipSync({
      [audio]: new Uint8Array(await clip.audio.arrayBuffer()),
      "metadata.json": strToU8(metadata),
    }, { level: 0 });
    await client.send(new PutObjectCommand({
      Bucket: target.bucket,
      Key: `stt-audio-dataset/${clip.id}.zip`,
      Body: body,
      ContentType: "application/zip",
      IfNoneMatch: "*",
    }), { abortSignal: AbortSignal.timeout(5_000) });
  } catch (error) {
    // A retry of an archived clip preserves the original.
    if (!(error instanceof Error && "$metadata" in error &&
      (error.$metadata as { httpStatusCode?: number } | undefined)?.httpStatusCode === 412)) {
      console.warn("STT dataset R2 upload unavailable");
    }
  } finally {
    client.destroy();
  }
}
