import assert from "node:assert/strict";
import test from "node:test";
import { businessDateForInstant, businessDayWindow, businessInterval, latestClosedBusinessDate } from "../src/lib/business-time.ts";
import { buildClosingWhatsAppRecap, summarizeClosingDay } from "../src/lib/closing.ts";
import { buildWhatsAppUrl, formatWhatsAppPhone } from "../src/lib/store.ts";
import type { Transaction } from "../src/lib/api/types.ts";

const at = (year: number, month: number, day: number, hour: number, minute = 0) => new Date(year, month - 1, day, hour, minute);

test("ordinary hours keep pre-opening catch-up on the previous business date", () => {
  const hours = { openingTime: "07:00", closingTime: "21:00" };
  assert.equal(businessDateForInstant(at(2026, 12, 6, 5), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 8), hours), "2026-12-06");
  assert.equal(latestClosedBusinessDate(at(2026, 12, 6, 8), hours), "2026-12-05");
  assert.equal(businessInterval("2026-12-05", hours).end.getTime(), at(2026, 12, 5, 21).getTime());
  // Daytime businessDayWindow spans full 00:00–24:00 so early/overtime sales match /dashboard "Hari ini"
  const dayWin = businessDayWindow("2026-12-06", hours);
  assert.equal(dayWin.start.getTime(), at(2026, 12, 6, 0).getTime());
  assert.equal(dayWin.end.getTime(), at(2026, 12, 7, 0).getTime());
});

test("overnight hours use the opening date through and after midnight", () => {
  const hours = { openingTime: "18:00", closingTime: "02:00" };
  assert.equal(businessDateForInstant(at(2026, 12, 6, 1), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 3), hours), "2026-12-05");
  assert.equal(businessDateForInstant(at(2026, 12, 6, 19), hours), "2026-12-06");
  assert.equal(latestClosedBusinessDate(at(2026, 12, 6, 19), hours), "2026-12-05");
  assert.equal(businessInterval("2026-12-05", hours).end.getTime(), at(2026, 12, 6, 2).getTime());
  const nightWin = businessDayWindow("2026-12-05", hours);
  assert.equal(nightWin.start.getTime(), at(2026, 12, 5, 18).getTime());
  assert.equal(nightWin.end.getTime(), at(2026, 12, 6, 18).getTime());
});

test("summarizeClosingDay aggregates revenue, payment split, expenses, pending voice, and top items", () => {
  const profile = { name: "Warung Maju", openingTime: "07:00", closingTime: "21:00", onboardingComplete: true };
  const txs: Transaction[] = [
    {
      id: "t1", type: "sale", at: at(2026, 12, 5, 11, 30).toISOString(), createdAt: at(2026, 12, 5, 11, 30).toISOString(), source: "kasir", paymentMethod: "tunai",
      items: [{ menuId: "nasi", name: "Nasi Putih", qty: 3, price: 5000 }, { menuId: "rendang", name: "Rendang", qty: 2, price: 18000 }],
      total: 51000,
    },
    {
      id: "t2", type: "sale", at: at(2026, 12, 5, 14, 0).toISOString(), createdAt: at(2026, 12, 5, 14, 0).toISOString(), source: "voice", paymentMethod: "qris", reviewStatus: "confirmed",
      items: [{ menuId: "nasi", name: "Nasi Putih", qty: 2, price: 5000 }, { menuId: "es-teh", name: "Es Teh", qty: 4, price: 4000 }],
      total: 26000,
    },
    {
      id: "t3", type: "sale", at: at(2026, 12, 5, 15, 0).toISOString(), createdAt: at(2026, 12, 5, 15, 0).toISOString(), source: "voice", reviewStatus: "pending",
      items: [{ menuId: "rendang", name: "Rendang", qty: 1, price: 18000 }],
      total: 18000,
    },
    {
      id: "t4", type: "belanja_modal", at: at(2026, 12, 5, 8, 0).toISOString(), createdAt: at(2026, 12, 5, 8, 0).toISOString(), source: "receipt",
      items: [{ name: "Beras", qty: 1, price: 20000 }],
      total: 20000,
    },
    {
      id: "t5", type: "staff_meal", at: at(2026, 12, 5, 16, 0).toISOString(), createdAt: at(2026, 12, 5, 16, 0).toISOString(), source: "manual",
      items: [{ menuId: "nasi", name: "Nasi Putih", qty: 1, price: 5000 }],
      total: 5000,
    },
    {
      id: "t-early", type: "sale", at: at(2026, 12, 5, 6, 15).toISOString(), createdAt: at(2026, 12, 5, 6, 15).toISOString(), source: "kasir", paymentMethod: "tunai",
      items: [{ menuId: "es-teh", name: "Es Teh", qty: 1, price: 4000 }],
      total: 4000,
    },
    {
      id: "t-demo", type: "sale", at: at(2026, 12, 5, 12, 0).toISOString(), createdAt: at(2026, 12, 5, 12, 0).toISOString(), source: "manual", isDemo: true,
      items: [{ menuId: "nasi", name: "Nasi Putih", qty: 10, price: 5000 }],
      total: 50000,
    },
  ];

  const summary = summarizeClosingDay(txs, "2026-12-05", profile);
  assert.equal(summary.revenue, 81000);
  assert.equal(summary.saleCount, 3);
  assert.equal(summary.belanjaModal, 20000);
  assert.equal(summary.operasional, 5000);
  assert.equal(summary.profit, 56000);
  assert.equal(summary.tunai, 55000);
  assert.equal(summary.qris, 26000);
  assert.equal(summary.otherPayment, 0);
  assert.equal(summary.pendingReviewCount, 1);
  assert.deepEqual(summary.topItems.map((i) => [i.name, i.qty]), [
    ["Nasi Putih", 5],
    ["Es Teh", 5],
    ["Rendang", 2],
  ]);

  const wa = buildClosingWhatsAppRecap(summary);
  assert.match(wa, /Warung Maju/);
  assert.match(wa, /Laba bersih/);
  assert.match(wa, /Nasi Putih ×5/);

  assert.equal(formatWhatsAppPhone("081234567890"), "6281234567890");
  assert.equal(formatWhatsAppPhone("+62 812-3456-7890"), "6281234567890");
  assert.equal(formatWhatsAppPhone(""), "");
  assert.equal(buildWhatsAppUrl("Halo", "081234567890"), "https://wa.me/6281234567890?text=Halo");
  assert.equal(buildWhatsAppUrl("Halo", ""), "https://wa.me/?text=Halo");
});
