import "server-only";
import { database } from "./db";
import { ApiError, fields, object } from "./http";
import type { StoreContext } from "./tenancy";
import type { Store, StoreInput } from "../api/types";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const row = (r: Record<string, unknown>): Store => ({
  id: String(r.id), name: String(r.name), city: String(r.city),
  openingTime: String(r.opening_time), closingTime: String(r.closing_time), createdAt: String(r.created_at),
});

export async function listStores(ctx: StoreContext): Promise<Store[]> {
  const res = await (await database()).execute({
    sql: "SELECT id,name,city,opening_time,closing_time,created_at FROM stores WHERE user_id=? AND user_id<>'' ORDER BY created_at, id",
    args: [ctx.userId],
  });
  return res.rows.map((r) => row(r as Record<string, unknown>));
}

function input(raw: unknown): StoreInput {
  const b = object(raw);
  fields(b, ["name", "city", "openingTime", "closingTime"]);
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 100) throw new ApiError(400, "name wajib diisi, maksimal 100 karakter");
  const city = typeof b.city === "string" ? b.city.trim() : "";
  if (city.length > 80) throw new ApiError(400, "city maksimal 80 karakter");
  for (const k of ["openingTime", "closingTime"] as const) {
    if (typeof b[k] !== "string" || !TIME.test(b[k] as string)) throw new ApiError(400, `${k} harus format HH:MM`);
  }
  return { name, city, openingTime: b.openingTime as string, closingTime: b.closingTime as string };
}

export async function createStore(ctx: StoreContext, raw: unknown): Promise<Store> {
  const i = input(raw);
  const store: Store = { ...i, id: `w${crypto.randomUUID().replace(/-/g, "").slice(0, 15)}`, createdAt: new Date().toISOString() };
  try {
    await (await database()).execute({
      sql: "INSERT INTO stores (id,user_id,name,city,opening_time,closing_time,created_at) VALUES (?,?,?,?,?,?,?)",
      args: [store.id, ctx.userId, store.name, store.city, store.openingTime, store.closingTime, store.createdAt],
    });
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String((error as Error)?.message))) {
      throw new ApiError(409, "Satu akun saat ini hanya mendukung satu toko");
    }
    throw error;
  }
  return store;
}

export async function updateStore(ctx: StoreContext, id: string, raw: unknown): Promise<Store> {
  const i = input(raw);
  const res = await (await database()).execute({
    sql: `UPDATE stores SET name=?,city=?,opening_time=?,closing_time=?
          WHERE id=? AND user_id=?
          RETURNING id,name,city,opening_time,closing_time,created_at`,
    args: [i.name, i.city, i.openingTime, i.closingTime, id, ctx.userId],
  });
  if (!res.rows.length) throw new ApiError(404, "warung tidak ditemukan");
  return row(res.rows[0] as Record<string, unknown>);
}
