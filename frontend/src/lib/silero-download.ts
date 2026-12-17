// Decoded byte lengths of the pinned ONNX Runtime 1.22 and Silero v6 assets.
const CACHE_NAME = "petung-silero-v6";
const ASSET_VERSION = "v6-1.22";
const files = [
  ["ort-wasm-simd-threaded.wasm", 11210254, "application/wasm"],
  ["silero_vad_v6.onnx", 2327524, "application/octet-stream"],
] as const;
export const SILERO_BYTES = files.reduce((sum, [, size]) => sum + size, 0);

export async function downloadSilero(signal: AbortSignal, progress: (bytes: number) => void) {
  let received = 0;
  const cachePromise = typeof caches !== "undefined" ? caches.open(CACHE_NAME).catch(() => null) : null;
  async function read([name, size, contentType]: typeof files[number]) {
    const url = `/silero-assets/${name}?v=${ASSET_VERSION}`;
    const cache = cachePromise ? await cachePromise : null;
    if (cache) {
      try {
        const cached = await cache.match(url);
        if (cached) {
          const buf = await cached.arrayBuffer();
          if (buf.byteLength === size) {
            received += size;
            progress(received);
            return new Uint8Array(buf);
          }
          await cache.delete(url).catch(() => {});
        }
      } catch {}
    }
    const response = await fetch(url, { signal });
    if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
      throw new Error("Silero asset unavailable");
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.length > size) throw new Error("Incomplete Silero asset");
        bytes.set(value, offset);
        offset += value.length;
        progress(received += value.length);
      }
    } else {
      const data = await response.arrayBuffer();
      if (data.byteLength !== size) throw new Error("Incomplete Silero asset");
      bytes.set(new Uint8Array(data));
      offset = data.byteLength;
      progress(received += offset);
    }
    if (offset !== size) throw new Error("Incomplete Silero asset");
    if (cache) {
      await cache.put(
        url,
        new Response(bytes.slice(), { headers: { "Content-Type": contentType } }),
      ).catch(() => {});
    }
    return bytes;
  }
  const [wasm, model] = await Promise.all(files.map(read));
  return { wasm, model };
}

type Assets = ReturnType<typeof downloadSilero>;
let current: {
  controller: AbortController;
  assets: Assets;
  bytes: number;
  listeners: Set<(bytes: number) => void>;
} | undefined;

// Preloader, Owner screen, and mic share one download & live progress stream.
export function prepareSilero(progress: (bytes: number) => void) {
  if (current) {
    current.listeners.add(progress);
    if (current.bytes > 0) progress(current.bytes);
    return current.assets;
  }
  const controller = new AbortController();
  const listeners = new Set<(bytes: number) => void>([progress]);
  const timer = setTimeout(() => controller.abort(), 120_000);
  const entry = { controller, assets: null as unknown as Assets, bytes: 0, listeners };
  const assets = downloadSilero(controller.signal, (bytes) => {
    entry.bytes = bytes;
    for (const listener of entry.listeners) listener(bytes);
  })
    .catch(error => {
      controller.abort();
      throw error;
    })
    .finally(() => {
      clearTimeout(timer);
      entry.listeners.clear();
    });
  entry.assets = assets;
  current = entry;
  return assets;
}

export function releaseSilero() {
  current?.controller.abort();
  current?.listeners.clear();
  current = undefined;
}
