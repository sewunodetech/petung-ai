import "server-only";
import { ApiError } from "./http";
import { growthDatabase } from "./growth/db";
import { todayWIB } from "../date";
import type { StoreContext } from "./tenancy";

/** Loose daily abuse-prevention limits per account. Not a paywall. */
export const AI_DAILY_LIMITS = { voice: 100, receipt: 30 } as const;
export type AiLimitKind = keyof typeof AI_DAILY_LIMITS;

const LABELS: Record<AiLimitKind, string> = { voice: "suara", receipt: "foto struk" };

function secondsUntilNextWibDay(now: number): string {
  const dayMs = 24 * 3600_000;
  const wibDayStart = Math.floor((now + 7 * 3600_000) / dayMs) * dayMs - 7 * 3600_000;
  return String(Math.max(1, Math.ceil((wibDayStart + dayMs - now) / 1000)));
}

/** Atomically counts one AI call for this account today (WIB). Throws 429 with a clear message when exhausted. */
export async function consumeAiLimit(
  ctx: Pick<StoreContext, "storeId" | "userId">,
  kind: AiLimitKind,
  now = Date.now(),
): Promise<{ kind: AiLimitKind; count: number; limit: number; day: string }> {
  const limit = AI_DAILY_LIMITS[kind];
  const day = todayWIB(new Date(now));
  const db = await growthDatabase();
  const res = await db.execute({
    sql: `INSERT INTO ai_usage(store_id,day,kind,count,updated_at) VALUES (?,?,?,1,?)
          ON CONFLICT(store_id,day,kind) DO UPDATE SET count=ai_usage.count+1, updated_at=excluded.updated_at
          WHERE ai_usage.count < ?
          RETURNING count`,
    args: [ctx.storeId, day, kind, new Date(now).toISOString(), limit],
  });
  if (!res.rows.length) {
    const message = kind === "voice"
      ? `Batas harian suara (${limit} per akun) sudah habis. Coba lagi besok.`
      : `Batas harian foto struk (${limit} per akun) sudah habis. Coba lagi besok.`;
    throw new ApiError(429, message, secondsUntilNextWibDay(now));
  }
  return { kind, count: Number(res.rows[0].count), limit, day };
}

export function aiLimitLabel(kind: AiLimitKind): string {
  return LABELS[kind];
}
