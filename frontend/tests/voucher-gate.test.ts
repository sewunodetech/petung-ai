import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  ensureFeatureAccess,
  refreshAccessSnapshot,
  registerVoucherSheet,
  setAccessSnapshot,
} from "../src/lib/voucher-gate";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  registerVoucherSheet(null);
  setAccessSnapshot(null);
});

function mockAccess(access: Record<string, unknown>) {
  globalThis.fetch = (async () => new Response(JSON.stringify({ access }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
}

test("active accounts proceed without opening the voucher sheet", async () => {
  mockAccess({ active: true, status: "active", remainingDays: 7 });
  let opened = 0;
  registerVoucherSheet(async () => { opened += 1; return true; });
  assert.equal(await ensureFeatureAccess(), true);
  assert.equal(opened, 0);
});

test("inactive accounts open the sheet once and continue only after a successful redeem", async () => {
  mockAccess({ active: false, status: "none" });
  let opened = 0;
  let grant = false;
  registerVoucherSheet(async () => { opened += 1; return grant; });
  await refreshAccessSnapshot();
  assert.equal(await ensureFeatureAccess(), false);
  assert.equal(opened, 1);
  grant = true;
  assert.equal(await ensureFeatureAccess(), true);
  assert.equal(opened, 2);
  registerVoucherSheet(null);
});
