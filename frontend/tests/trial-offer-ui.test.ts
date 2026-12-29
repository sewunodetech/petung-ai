import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { getAccessSnapshot, refreshAccessSnapshot, setAccessSnapshot } from "../src/lib/voucher-gate";

const root = path.join(import.meta.dirname, "..");
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  setAccessSnapshot(null);
});

test("refreshAccessSnapshot menyimpan ajakan trialVoucher dari /api/v1/access", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({
    access: { active: false, status: "none" },
    paymentsOpen: false,
    trialVoucher: { code: "SEBUT7HARI", days: 7 },
  }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  await refreshAccessSnapshot();
  assert.deepEqual(getAccessSnapshot()?.trialVoucher, { code: "SEBUT7HARI", days: 7 });
});

test("AccessGate menampilkan ajakan hanya saat belum aktif dan mengisi kode tanpa mengirim otomatis", () => {
  const source = readFileSync(path.join(root, "src/components/AccessGate.tsx"), "utf8");
  assert.match(source, /access\?\.status === "none" && access\.trialVoucher/);
  assert.match(source, /className="voucher-trial-offer"/);
  const offerStart = source.lastIndexOf("<button", source.indexOf('className="voucher-trial-offer"'));
  const offerBlock = source.slice(offerStart, source.indexOf('id="voucher-sheet-code"', offerStart));
  assert.match(offerBlock, /type="button"/);
  assert.match(offerBlock, /setCode\(access\.trialVoucher!\.code\)/);
  assert.ok(!offerBlock.includes("submit("), "ajakan tidak boleh submit otomatis");
  assert.ok(!offerBlock.includes("fetch("), "ajakan tidak boleh memanggil redeem langsung");
  assert.match(source, /Pakai kode/);
});
