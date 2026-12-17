import test from "node:test";
import assert from "node:assert/strict";
import { TranscriptBatcher, type TranscriptBatch } from "../src/lib/transcript-batcher";
import { UtteranceQueue } from "../src/lib/utterance-queue";
import { INCOMPLETE_SPEECH, voiceReview } from "../src/lib/voice-batches";

function setup(transcribe: (audio: Blob) => Promise<{ text: string }>, maxAttempts = 1) {
  const batches: TranscriptBatch[] = [];
  const batcher = new TranscriptBatcher({ onBatch: batch => batches.push(batch) });
  const queue = new UtteranceQueue({
    maxAttempts, transcribe, wait: async () => {},
    onText: text => batcher.addFinal(text),
    onMissingClip: () => batcher.markMissingClip(),
    onPending: n => batcher.setHeld(n > 0),
    onError: () => {},
  });
  return { batcher, batches, queue };
}

for (const failed of [0, 1, 2]) {
  test("partial order stays pending when clip " + (failed + 1) + " fails", async () => {
    const parts = ["nasi", "rendang", "tiga"];
    const { batcher, batches, queue } = setup(async audio => {
      const text = await audio.text();
      if (text === parts[failed]) throw new Error("timeout");
      return { text };
    });
    for (const part of parts) void queue.push(new Blob([part]));
    await queue.drain();
    batcher.stop();
    assert.equal(batches.length, 1);
    assert.equal(batches[0].transcript, parts.filter((_, i) => i !== failed).join(" "));
    assert.equal(batches[0].lowConfidence, true);
    assert.deepEqual(voiceReview(batches[0], []), { reviewStatus: "pending", unmatched: [INCOMPLETE_SPEECH] });
    assert.deepEqual(voiceReview(batches[0], ["ayam"]).unmatched, [INCOMPLETE_SPEECH, "ayam"]);
    batcher.addFinal("es teh satu");
    assert.equal(voiceReview(batcher.stop()!, []).reviewStatus, "confirmed");
  });
}

test("manual flush waits for a missing quantity even if upload returns no speech", async () => {
  const { batcher, batches, queue } = setup(async () => { throw new Error("Suara tidak terdeteksi."); });
  batcher.addFinal("nasi rendang");
  void queue.push(new Blob(["tiga"]));
  assert.equal(batcher.flush("manual"), null);
  await queue.drain();
  assert.equal(batches.length, 1);
  assert.equal(voiceReview(batches[0], []).reviewStatus, "pending");
});

test("successful retry does not mark the order incomplete", async () => {
  let attempts = 0;
  const { batcher, queue } = setup(async () => {
    if (++attempts === 1) throw new Error("timeout");
    return { text: "tiga" };
  }, 2);
  batcher.addFinal("nasi rendang");
  await queue.push(new Blob(["tiga"]));
  const batch = batcher.stop()!;
  assert.equal(batch.transcript, "nasi rendang tiga");
  assert.equal(voiceReview(batch, []).reviewStatus, "confirmed");
});

test("an ignored clip preserves a clean order but does not erase an earlier gap", async () => {
  for (const interrupted of [false, true]) {
    const { batcher, queue } = setup(async () => ({ text: "", ignored: true }));
    batcher.addFinal("nasi rendang tiga");
    if (interrupted) batcher.markMissingClip();
    await queue.push(new Blob(["terima kasih"]));
    const batch = batcher.stop()!;
    assert.equal(batch.transcript, "nasi rendang tiga");
    assert.equal(voiceReview(batch, []).reviewStatus, interrupted ? "pending" : "confirmed");
  }
});
