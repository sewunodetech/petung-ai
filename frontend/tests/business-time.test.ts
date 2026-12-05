import assert from "node:assert/strict";
import test from "node:test";
import { businessDateForInstant, businessInterval, latestClosedBusinessDate } from "../src/lib/business-time.ts";

const at = (year: number, month: number, day: number, hour: number, minute = 0) => new Date(year, month - 1, day, hour, minute);

test("ordinary hours keep pre-opening catch-up on the previous business date", () => {
  const hours = { openingTime: "07:00", closingTime: "21:00" };
  assert.equal(businessDateForInstant(at(2026, 12, 6, 5), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 8), hours), "2026-12-06");
  assert.equal(latestClosedBusinessDate(at(2026, 12, 6, 8), hours), "2026-12-05");
  assert.equal(businessInterval("2026-12-05", hours).end.getTime(), at(2026, 12, 5, 21).getTime());
});

test("overnight hours use the opening date through and after midnight", () => {
  const hours = { openingTime: "18:00", closingTime: "02:00" };
  assert.equal(businessDateForInstant(at(2026, 12, 6, 1), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 3), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 19), hours), "2026-12-06");
  assert.equal(latestClosedBusinessDate(at(2026, 12, 6, 19), hours), "2026-12-05");
  assert.equal(businessInterval("2026-12-05", hours).end.getTime(), at(2026, 12, 6, 2).getTime());
});
