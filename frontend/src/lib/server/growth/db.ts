import "server-only";
import type { Client, Transaction } from "@libsql/client";
import { database } from "../db";
import { migrateGrowthV1 } from "../migrations/growth-v1";
import { migrateTenancyV1 } from "../migrations/tenancy-v1";
import { migrateAiLimitsV1 } from "../migrations/ai-limits-v1";
import { migrateAccessGrandfatherV1 } from "../migrations/access-grandfather-v1";
import { migratePaymentsV1 } from "../migrations/payments-v1";
import { migratePaymentPromoV1 } from "../migrations/payment-promo-v1";
import { migrateAdminMetricsV1 } from "../migrations/admin-metrics-v1";
import { migratePerformanceV1 } from "../migrations/performance-v1";
import { migrateMenuSeedV1 } from "../migrations/menu-seed-v1";

let ready: Promise<void> | undefined;

/** Customer DB with growth tables ensured (lazy, additive, idempotent). */
export async function growthDatabase(): Promise<Client> {
  const db = await database();
  ready ??= (async () => {
    // Growth tables join stores/users, so the additive tenancy schema must exist first.
    await migrateTenancyV1(db);
    await migrateAdminMetricsV1(db);
    await migrateMenuSeedV1(db);
    await migrateGrowthV1(db);
    await migrateAiLimitsV1(db);
    await migrateAccessGrandfatherV1(db);
    await migratePaymentsV1(db);
    await migratePaymentPromoV1(db);
    await migratePerformanceV1(db);
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  await ready;
  return db;
}

export type SqlExecutor = Client | Transaction;
