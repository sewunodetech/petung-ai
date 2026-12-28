import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { detectImageMime, sanitizeImage, stripJpegMetadata, stripPngMetadata, stripWebpMetadata, MAX_PROOF_BYTES } from "../src/lib/server/payment-image";

const root = path.join(import.meta.dirname, "..");
const qrisJpeg = readFileSync(path.join(root, "public/payments/qris-webkitin.jpg"));
const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const tinyHeic = readFileSync(path.join(root, "tests/fixtures/tiny.heic"));

function withJpegExif(source: Buffer, marker = "EXIF-PRIVATE-GPS-12345"): Buffer {
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from(marker, "latin1")]);
  const length = payload.length + 2;
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, length >> 8, length & 0xff]), payload]);
  return Buffer.concat([source.subarray(0, 2), segment, source.subarray(2)]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  // The sanitizer validates chunk framing, not CRCs.
  return out;
}

function pngWithMetadata(source: Buffer): Buffer {
  const ihdrEnd = 8 + 12 + 13;
  const withExtra = Buffer.concat([
    source.subarray(0, ihdrEnd),
    pngChunk("eXIf", Buffer.from("MM\0*GPS-PRIVATE", "latin1")),
    pngChunk("tEXt", Buffer.from("Comment\0private note", "latin1")),
    source.subarray(ihdrEnd),
  ]);
  return withExtra;
}

function webpChunk(fourcc: string, data: Buffer): Buffer {
  const padded = data.length % 2 ? Buffer.concat([data, Buffer.from([0])]) : data;
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, "latin1");
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, padded]);
}

function webpWithMetadata(): Buffer {
  const vp8x = Buffer.from([0x0c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const body = Buffer.concat([
    webpChunk("VP8X", vp8x),
    webpChunk("VP8 ", Buffer.from([0x00, 0x01, 0x02, 0x03])),
    webpChunk("EXIF", Buffer.from("Exif\0\0GPS-PRIVATE", "latin1")),
    webpChunk("XMP ", Buffer.from("<x:xmpmeta>private</x:xmpmeta>", "latin1")),
  ]);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(body.length + 4, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, body]);
}

test("detects real image types from magic bytes and rejects fake extensions", async () => {
  assert.equal(detectImageMime(qrisJpeg), "image/jpeg");
  assert.equal(detectImageMime(tinyPng), "image/png");
  assert.equal(detectImageMime(webpWithMetadata()), "image/webp");
  assert.equal(detectImageMime(tinyHeic), "image/heic");
  assert.equal(detectImageMime(Buffer.from("<html><script>alert(1)</script></html>")), null);
  assert.equal(detectImageMime(Buffer.from("plain text renamed to bukti.jpg")), null);
  await assert.rejects(sanitizeImage(Buffer.from("<html>not an image</html>")), (err: { status?: number }) => err.status === 415);
});

test("JPEG metadata stripping removes APP1 EXIF and keeps the image bytes intact", async () => {
  const dirty = withJpegExif(qrisJpeg);
  assert.ok(dirty.includes(Buffer.from("EXIF-PRIVATE-GPS-12345")));
  const clean = stripJpegMetadata(dirty);
  assert.equal(clean[0], 0xff);
  assert.equal(clean[1], 0xd8);
  assert.equal(clean[clean.length - 2], 0xff);
  assert.equal(clean[clean.length - 1], 0xd9);
  assert.ok(!Buffer.from(clean).includes(Buffer.from("EXIF-PRIVATE-GPS-12345")));
  const result = await sanitizeImage(dirty);
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.originalMime, "image/jpeg");
  assert.ok(!Buffer.from(result.bytes).includes(Buffer.from("EXIF-PRIVATE-GPS-12345")));
  // Original image dimensions/data still decode as JPEG after stripping.
  assert.equal(detectImageMime(result.bytes), "image/jpeg");
});

test("PNG metadata stripping removes eXIf and text chunks while keeping critical chunks", async () => {
  const dirty = pngWithMetadata(tinyPng);
  assert.ok(dirty.includes(Buffer.from("eXIf")));
  const clean = Buffer.from(stripPngMetadata(dirty));
  assert.ok(!clean.includes(Buffer.from("eXIf")));
  assert.ok(!clean.includes(Buffer.from("tEXt")));
  assert.ok(clean.includes(Buffer.from("IHDR")));
  assert.ok(clean.includes(Buffer.from("IDAT")));
  assert.ok(clean.includes(Buffer.from("IEND")));
  const result = await sanitizeImage(dirty);
  assert.equal(result.mime, "image/png");
  assert.ok(!Buffer.from(result.bytes).includes(Buffer.from("GPS-PRIVATE")));
});

test("WebP metadata stripping removes EXIF/XMP chunks and clears VP8X flags", async () => {
  const dirty = webpWithMetadata();
  const clean = Buffer.from(stripWebpMetadata(dirty));
  assert.equal(clean.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(clean.subarray(8, 12).toString("latin1"), "WEBP");
  assert.equal(clean.readUInt32LE(4), clean.length - 8);
  assert.ok(!clean.includes(Buffer.from("EXIF")));
  assert.ok(!clean.includes(Buffer.from("XMP ")));
  assert.ok(!clean.includes(Buffer.from("GPS-PRIVATE")));
  assert.equal(clean[20] & 0x0c, 0, "VP8X EXIF/XMP flag bits cleared");
  const result = await sanitizeImage(dirty);
  assert.equal(result.mime, "image/webp");
});

test("HEIC proof is converted to metadata-free JPEG", async () => {
  const result = await sanitizeImage(tinyHeic);
  assert.equal(result.originalMime, "image/heic");
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.bytes[0], 0xff);
  assert.equal(result.bytes[1], 0xd8);
  assert.ok(!Buffer.from(result.bytes).includes(Buffer.from("Exif")));
  assert.ok(result.bytes.length > 100);
});

test("oversized and malformed images are rejected with clear errors", async () => {
  const oversized = Buffer.concat([qrisJpeg, Buffer.alloc(MAX_PROOF_BYTES)]);
  await assert.rejects(sanitizeImage(oversized), (err: { status?: number; message?: string }) => err.status === 413 && /5 MB/.test(String(err.message)));
  const oversizedHeic = Buffer.concat([tinyHeic, Buffer.alloc(MAX_PROOF_BYTES)]);
  await assert.rejects(sanitizeImage(oversizedHeic), (err: { status?: number; message?: string }) => err.status === 413 && /tangkapan layar atau JPG/.test(String(err.message)));
  await assert.rejects(sanitizeImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), (err: { status?: number }) => err.status === 415);
  await assert.rejects(sanitizeImage(Buffer.from(pngWithMetadata(tinyPng).subarray(0, 30))), (err: { status?: number }) => err.status === 415);
});
