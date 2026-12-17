import { copyFileSync, mkdirSync } from "node:fs";

const out = new URL("../public/silero-assets/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const path of [
  "@ricky0123/vad-web/dist/silero_vad_v6.onnx",
  "onnxruntime-web/dist/ort.wasm.bundle.min.mjs",
  "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
  "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
]) {
  copyFileSync(new URL("../node_modules/" + path, import.meta.url), new URL(path.split("/").pop(), out));
}
