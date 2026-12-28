import { ApiError } from "./http";

export type ProofImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/heic";
export type StoredImageMime = "image/jpeg" | "image/png" | "image/webp";

export const MAX_PROOF_BYTES = 5 * 1024 * 1024;

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return Buffer.from(bytes.subarray(start, start + length)).toString("latin1");
}

/** Detect the real file type from its magic bytes. Client-supplied names and MIME types are ignored. */
export function detectImageMime(input: Uint8Array): ProofImageMime | null {
  if (input.length < 12) return null;
  if (input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return "image/jpeg";
  if (
    input[0] === 0x89 && input[1] === 0x50 && input[2] === 0x4e && input[3] === 0x47
    && input[4] === 0x0d && input[5] === 0x0a && input[6] === 0x1a && input[7] === 0x0a
  ) return "image/png";
  if (ascii(input, 0, 4) === "RIFF" && ascii(input, 8, 4) === "WEBP") return "image/webp";
  if (ascii(input, 4, 4) === "ftyp") {
    const boxSize = Math.min(input.length, Math.max(12, ((input[0] << 24) | (input[1] << 16) | (input[2] << 8) | input[3]) >>> 0));
    const brands: string[] = [];
    for (let offset = 8; offset + 4 <= Math.min(boxSize, 64); offset += 4) brands.push(ascii(input, offset, 4));
    if (brands.includes("avif") || brands.includes("avis")) return null;
    if (brands.some((brand) => HEIC_BRANDS.has(brand))) return "image/heic";
  }
  return null;
}

/** Removes EXIF/XMP/IPTC/comments from JPEG without touching image data. */
export function stripJpegMetadata(input: Uint8Array): Uint8Array {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new ApiError(415, "Berkas gambar tidak valid.");
  const chunks: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let pos = 2;
  let sawScan = false;
  while (pos < input.length) {
    if (input[pos] !== 0xff) throw new ApiError(415, "Berkas gambar tidak valid.");
    const markerStart = pos;
    while (pos < input.length && input[pos] === 0xff) pos++;
    if (pos >= input.length) throw new ApiError(415, "Berkas gambar tidak valid.");
    const marker = input[pos++];
    if (marker === 0xd9) {
      chunks.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0xda) {
      // Start of scan: copy all compressed image data untouched.
      chunks.push(Buffer.from(input.subarray(markerStart)));
      sawScan = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (pos + 2 > input.length) throw new ApiError(415, "Berkas gambar tidak valid.");
    const length = (input[pos] << 8) | input[pos + 1];
    if (length < 2 || pos + length > input.length) throw new ApiError(415, "Berkas gambar tidak valid.");
    const segment = Buffer.from(input.subarray(markerStart, pos + length));
    // APP1 (EXIF/XMP), APP13 (IPTC), and COM (comments) can carry personal metadata.
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) chunks.push(segment);
    pos += length;
  }
  if (!sawScan) throw new ApiError(415, "Berkas gambar tidak valid.");
  return Buffer.concat(chunks);
}

/** Removes metadata chunks from PNG (keeps IHDR/PLTE/tRNS/IDAT/IEND and other critical chunks). */
export function stripPngMetadata(input: Uint8Array): Uint8Array {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (input.length < 33 || !Buffer.from(input.subarray(0, 8)).equals(signature)) throw new ApiError(415, "Berkas gambar tidak valid.");
  const dropTypes = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  const chunks: Buffer[] = [signature];
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let pos = 8;
  let sawEnd = false;
  while (pos + 12 <= input.length) {
    const length = view.getUint32(pos);
    const end = pos + 12 + length;
    if (end > input.length) throw new ApiError(415, "Berkas gambar tidak valid.");
    const type = ascii(input, pos + 4, 4);
    if (!dropTypes.has(type)) chunks.push(Buffer.from(input.subarray(pos, end)));
    pos = end;
    if (type === "IEND") { sawEnd = true; break; }
  }
  if (!sawEnd) throw new ApiError(415, "Berkas gambar tidak valid.");
  return Buffer.concat(chunks);
}

/** Removes EXIF/XMP chunks from WebP and clears their VP8X flags. */
export function stripWebpMetadata(input: Uint8Array): Uint8Array {
  if (input.length < 20 || ascii(input, 0, 4) !== "RIFF" || ascii(input, 8, 4) !== "WEBP") throw new ApiError(415, "Berkas gambar tidak valid.");
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const declaredEnd = Math.min(input.length, 8 + view.getUint32(4));
  const chunks: Buffer[] = [];
  let pos = 12;
  while (pos + 8 <= declaredEnd) {
    const fourcc = ascii(input, pos, 4);
    const size = view.getUint32(pos + 4, true);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    const paddedEnd = dataEnd + (size % 2);
    if (dataEnd > input.length || paddedEnd > input.length) throw new ApiError(415, "Berkas gambar tidak valid.");
    const keep = fourcc !== "EXIF" && fourcc !== "XMP ";
    if (keep) {
      if (fourcc === "VP8X" && size >= 1) {
        const copy = Buffer.from(input.subarray(pos, paddedEnd));
        // VP8X flags: clear EXIF (0x08) and XMP (0x04) bits once those chunks are removed.
        copy[8] = copy[8] & ~0x08 & ~0x04;
        chunks.push(copy);
      } else {
        chunks.push(Buffer.from(input.subarray(pos, paddedEnd)));
      }
    }
    pos = paddedEnd;
  }
  if (!chunks.length) throw new ApiError(415, "Berkas gambar tidak valid.");
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(body.length + 4, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, body]);
}

async function convertHeicToJpeg(input: Uint8Array): Promise<Uint8Array> {
  try {
    const { default: convert } = await import("heic-convert");
    const output = await convert({ buffer: input, format: "JPEG", quality: 0.9 });
    return Buffer.from(output as ArrayBuffer);
  } catch {
    throw new ApiError(415, "Foto HEIC tidak bisa dibaca. Coba unggah JPG, PNG, atau WebP.");
  }
}

/**
 * Validate by content, cap at 5 MB, strip personal metadata, and normalize HEIC to JPEG.
 * Payment proofs are re-encoded HEIC (no metadata), or metadata-stripped JPEG/PNG/WebP.
 */
export async function sanitizeImage(input: Uint8Array): Promise<{ bytes: Uint8Array; mime: StoredImageMime; originalMime: ProofImageMime }> {
  if (!input.length) throw new ApiError(400, "Pilih foto bukti bayar terlebih dahulu.");
  const originalMime = detectImageMime(input);
  if (input.length > MAX_PROOF_BYTES) {
    if (originalMime === "image/heic") throw new ApiError(413, "Ukuran foto HEIC maksimal 5 MB. Pilih tangkapan layar atau JPG yang lebih kecil.");
    throw new ApiError(413, "Ukuran bukti bayar maksimal 5 MB.");
  }
  if (!originalMime) throw new ApiError(415, "Bukti bayar harus berupa gambar JPG, PNG, WebP, atau HEIC.");
  if (originalMime === "image/jpeg") return { bytes: stripJpegMetadata(input), mime: "image/jpeg", originalMime };
  if (originalMime === "image/png") return { bytes: stripPngMetadata(input), mime: "image/png", originalMime };
  if (originalMime === "image/webp") return { bytes: stripWebpMetadata(input), mime: "image/webp", originalMime };
  const converted = await convertHeicToJpeg(input);
  if (converted.length > MAX_PROOF_BYTES) throw new ApiError(413, "Ukuran foto bukti setelah dikonversi melebihi 5 MB.");
  return { bytes: stripJpegMetadata(new Uint8Array(converted.buffer, converted.byteOffset, converted.byteLength)), mime: "image/jpeg", originalMime };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}
