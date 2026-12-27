import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDate, formatDateTime, formatDayKey, formatMonthKey } from "../src/app/admin/ui";

test("admin date helpers use Indonesian dates in WIB", () => {
  assert.equal(formatDate("2026-11-29T00:00:00+07:00"), "29 Nov 2026");
  assert.equal(formatDate("2026-12-27T17:00:00Z"), "28 Des 2026");
  assert.equal(formatDateTime("2026-12-28T00:49:00+07:00"), "28 Des 2026, 00.49");
  assert.equal(formatDateTime("2026-12-27T17:49:00Z"), "28 Des 2026, 00.49");
  assert.equal(formatDayKey("2026-11-29"), "29 Nov 2026");
  assert.equal(formatMonthKey("2026-12"), "Des 2026");
  assert.equal(formatDayKey("bukan-tanggal"), "bukan-tanggal");
  assert.equal(formatMonthKey("bukan-bulan"), "bukan-bulan");
  assert.equal(formatDate(""), "–");
  assert.equal(formatDateTime(""), "–");
});
