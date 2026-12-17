// One outstanding 32 ms frame per worker. Each recording owns its recurrent state.
import * as ort from "./silero-assets/ort.wasm.bundle.min.mjs";

async function start({ wasm, model }) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasm;
  const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  const sr = new ort.Tensor("int64", [16000n]);
  let state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
  const samples = new Float32Array(64 + 512);
  self.onmessage = async ({ data }) => {
    try {
      samples.set(data, 64);
      const input = new ort.Tensor("float32", samples, [1, samples.length]);
      const result = await session.run({ input, sr, state });
      state = result.stateN;
      samples.copyWithin(0, 512);
      self.postMessage(result.output.data[0]);
    } catch {
      self.postMessage("failed");
    }
  };
  self.postMessage("ready");
}

self.onmessage = ({ data }) => start(data).catch(() => self.postMessage("failed"));
