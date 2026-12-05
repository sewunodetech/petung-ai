import assert from "node:assert/strict";
import { test } from "node:test";
import type { NewTransaction, ParsedOrder, Transaction } from "../src/lib/api/types";
import { recordVoiceOrder, saveVoiceDraft } from "../src/lib/voiceOrders";
import { receiptTimestamp, todayWIB } from "../src/lib/date";

const nasi = { menuId: "nasi", name: "Nasi Putih", qty: 2, price: 5000 };
function voiceApi(result: ParsedOrder) {
  const saved: NewTransaction[] = [];
  return {
    saved,
    async parseOrder(text: string, context: "kasir" | "owner") {
      assert(text.length > 0);
      assert.equal(context, "owner");
      return result;
    },
    async createTransaction(tx: NewTransaction): Promise<Transaction> {
      saved.push(tx);
      return { ...tx, id: "saved", total: 10000, createdAt: new Date().toISOString() };
    },
  };
}

test("partial speech waits for explicit review and only saves transaction fields after confirmation", async () => {
  const api = voiceApi({ kind: "sale", items: [nasi], total: 10000, unmatched: ["ayam kremes"] });
  const result = await recordVoiceOrder(api, "nasi dua ayam kremes", false);
  assert.equal(result.kind, "review");
  assert.equal(api.saved.length, 0);
  if (result.kind !== "review") throw new Error("review expected");
  assert.deepEqual(result.draft.unmatched, ["ayam kremes"]);
  assert.equal(result.draft.items[0].menuId, "nasi");
  await saveVoiceDraft(api, result.draft);
  assert.equal(api.saved.length, 1);
  assert.equal(api.saved[0].transcript, "nasi dua ayam kremes");
  assert.equal(api.saved[0].items[0].qty, 2);
  assert(!("reviewId" in api.saved[0]));
  assert(!("unmatched" in api.saved[0]));
});

test("fully recognized speech saves immediately and respects staff meal mode", async () => {
  const api = voiceApi({ kind: "sale", items: [nasi], total: 10000, unmatched: [] });
  const result = await recordVoiceOrder(api, "nasi dua", true);
  assert.equal(result.kind, "saved");
  assert.equal(api.saved.length, 1);
  assert.equal(api.saved[0].type, "staff_meal");
  assert.equal(api.saved[0].note, "Konsumsi karyawan");
});

test("unknown-only speech can be matched in a draft while empty speech results stay unsaved", async () => {
  const unknown = voiceApi({ kind: "sale", items: [], total: 0, unmatched: ["ayam kremes"] });
  assert.equal((await recordVoiceOrder(unknown, "ayam kremes", false)).kind, "review");
  assert.equal(unknown.saved.length, 0);
  const empty = voiceApi({ kind: "sale", items: [], total: 0, unmatched: [] });
  assert.equal((await recordVoiceOrder(empty, "halo", false)).kind, "empty");
  assert.equal(empty.saved.length, 0);
});

test("receipt dates use WIB regardless of the device timezone and reject invalid calendar dates", () => {
  assert.equal(todayWIB(new Date("2026-12-05T17:01:00Z")), "2026-12-06");
  assert.equal(receiptTimestamp("2026-12-04"), "2026-12-04T00:00:00+07:00");
  assert.equal(new Date(receiptTimestamp("2026-12-04")).toISOString(), "2026-12-03T17:00:00.000Z");
  assert.equal(receiptTimestamp("2024-02-29"), "2024-02-29T00:00:00+07:00");
  for (const date of ["", "2026-02-29", "2026-02-30", "2026-13-01", "2026-04-31", "2026-1-2"]) {
    assert.throws(() => receiptTimestamp(date), /Tanggal struk tidak valid/);
  }
});
