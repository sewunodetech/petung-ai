// Decoded byte lengths of the pinned ONNX Runtime 1.22 and Silero v6 assets.
const files = [
  ["ort-wasm-simd-threaded.wasm", 11210254],
  ["silero_vad_v6.onnx", 2327524],
] as const;
export const SILERO_BYTES = files.reduce((sum, [, size]) => sum + size, 0);

export async function downloadSilero(signal: AbortSignal, progress: (bytes: number) => void) {
  let received = 0;
  async function read([name, size]: typeof files[number]) {
    const response = await fetch("/silero-assets/" + name, { signal });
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
        bytes.set(value, offset);
        offset += value.length;
        progress(received += value.length);
      }
    } else {
      const data = await response.arrayBuffer();
      bytes.set(new Uint8Array(data));
      offset = data.byteLength;
      progress(received += offset);
    }
    if (offset !== size) throw new Error("Incomplete Silero asset");
    return bytes;
  }
  const [wasm, model] = await Promise.all(files.map(read));
  return { wasm, model };
}

type Assets = ReturnType<typeof downloadSilero>;
let current: { controller: AbortController; assets: Assets } | undefined;

// The settings screen and mic share one download for the lifetime of this screen.
export function prepareSilero(progress: (bytes: number) => void) {
  if (current) return current.assets;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  const assets = downloadSilero(controller.signal, progress)
    .catch(error => {
      controller.abort();
      throw error;
    })
    .finally(() => clearTimeout(timer));
  current = { controller, assets };
  return assets;
}

export function releaseSilero() {
  current?.controller.abort();
  current = undefined;
}
