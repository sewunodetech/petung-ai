import "server-only";
import { database } from "./db";
import { ApiError, fields, object } from "./http";
import { getProfile } from "./profile";
import { DEFAULT_STORE_ID, type Store, type StoreInput } from "../api/types";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const noTable = (e: unknown) => /no such table: stores/i.test(String((e as Error)?.message));

/** Until migration stores_v1 runs, the only warung is the PWA's, derived from the store profile. */
async function defaultStore(): Promise<Store> {
  const p = await getProfile().catch(() => null);
  return { id: DEFAULT_STORE_ID, name: p?.name || "Warung saya", city: "", openingTime: p?.openingTime ?? "07:00", closingTime: p?.closingTime ?? "21:00", createdAt: p?.updatedAt ?? "" };
}

const row = (r: Record<string, unknown>): Store => ({ id: String(r.id), name: String(r.name), city: String(r.city), openingTime: String(r.opening_time), closingTime: String(r.closing_time), createdAt: String(r.created_at) });

export async function listStores(): Promise<Store[]> {
  try {
    const res = await (await database()).execute("SELECT id,name,city,opening_time,closing_time,created_at FROM stores ORDER BY id<>'default', created_at, id");
    return res.rows.length ? res.rows.map((r) => row(r as Record<string, unknown>)) : [await defaultStore()];
  } catch (e) {
    if (noTable(e)) return [await defaultStore()];
    throw e;
  }
}

function input(raw: unknown): StoreInput {
  const b = object(raw);
  fields(b, ["name", "city", "openingTime", "closingTime"]);
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 100) throw new ApiError(400, "name wajib diisi, maksimal 100 karakter");
  const city = typeof b.city === "string" ? b.city.trim() : "";
  if (city.length > 80) throw new ApiError(400, "city maksimal 80 karakter");
  for (const k of ["openingTime", "closingTime"] as const) if (typeof b[k] !== "string" || !TIME.test(b[k] as string)) throw new ApiError(400, `${k} harus format HH:MM`);
  return { name, city, openingTime: b.openingTime as string, closingTime: b.closingTime as string };
}

const needsMigration = () => new ApiError(409, "Multi-warung belum aktif di database: migrasi stores_v1 belum dijalankan");

export async function createStore(raw: unknown): Promise<Store> {
  const i = input(raw);
  const store: Store = { ...i, id: `w${crypto.randomUUID().replace(/-/g, "").slice(0, 15)}`, createdAt: new Date().toISOString() };
  try {
    await (await database()).execute({ sql: "INSERT INTO stores (id,name,city,opening_time,closing_time,created_at) VALUES (?,?,?,?,?,?)", args: [store.id, store.name, store.city, store.openingTime, store.closingTime, store.createdAt] });
  } catch (e) { if (noTable(e)) throw needsMigration(); throw e; }
  return store;
}

export async function updateStore(id: string, raw: unknown): Promise<Store> {
  const i = input(raw);
  try {
    const res = await (await database()).execute({ sql: "UPDATE stores SET name=?,city=?,opening_time=?,closing_time=? WHERE id=? RETURNING id,name,city,opening_time,closing_time,created_at", args: [i.name, i.city, i.openingTime, i.closingTime, id] });
    if (!res.rows.length) throw new ApiError(404, "warung tidak ditemukan");
    return row(res.rows[0] as Record<string, unknown>);
  } catch (e) { if (noTable(e)) throw needsMigration(); throw e; }
}
