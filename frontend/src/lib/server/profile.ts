import "server-only";
import { database } from "./db";
import { ApiError, fields, object } from "./http";
import type { StoreContext } from "./tenancy";

export interface ServerProfile {
  name: string;
  openingTime: string;
  closingTime: string;
  whatsappNumber: string;
  onboardingComplete: boolean;
  updatedAt: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function getProfile(ctx: Pick<StoreContext, "storeId">): Promise<ServerProfile | null> {
  const res = await (await database()).execute({
    sql: "SELECT value FROM store_profiles WHERE store_id=?",
    args: [ctx.storeId],
  });
  if (!res.rows.length) return null;
  return JSON.parse(String(res.rows[0].value)) as ServerProfile;
}

export async function saveProfile(ctx: StoreContext, raw: unknown): Promise<ServerProfile> {
  const body = object(raw);
  fields(body, ["name", "openingTime", "closingTime", "whatsappNumber", "onboardingComplete", "completedAt"]);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100) throw new ApiError(400, "name wajib diisi, maksimal 100 karakter");
  for (const k of ["openingTime", "closingTime"] as const) {
    if (typeof body[k] !== "string" || !TIME.test(body[k] as string)) throw new ApiError(400, `${k} harus format HH:MM`);
  }
  const wa = body.whatsappNumber ?? "";
  if (typeof wa !== "string" || wa.length > 30) throw new ApiError(400, "whatsappNumber maksimal 30 karakter");
  const profile: ServerProfile = {
    name, openingTime: body.openingTime as string, closingTime: body.closingTime as string,
    whatsappNumber: wa.trim(), onboardingComplete: body.onboardingComplete !== false, updatedAt: new Date().toISOString(),
  };
  const db = await database();
  await db.batch([
    {
      sql: `INSERT INTO store_profiles(store_id,user_id,value,updated_at) VALUES (?,?,?,?)
            ON CONFLICT(store_id) DO UPDATE SET user_id=excluded.user_id, value=excluded.value, updated_at=excluded.updated_at`,
      args: [ctx.storeId, ctx.userId, JSON.stringify(profile), profile.updatedAt],
    },
    {
      sql: "UPDATE stores SET name=?, opening_time=?, closing_time=? WHERE id=? AND user_id=?",
      args: [profile.name, profile.openingTime, profile.closingTime, ctx.storeId, ctx.userId],
    },
  ], "write");
  return profile;
}
