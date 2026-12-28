import "server-only";
import { SEED_MENU } from "../menu";
import { requireSession } from "./auth";
import { database } from "./db";
import { storeIdForUser } from "./ids";
import { migrateTenancyV1 } from "./migrations/tenancy-v1";

export { storeIdForUser };

/** Server-derived identity for every store-scoped query. Never taken from request input. */
export interface StoreContext {
  storeId: string;
  userId: string;
}

export const LOCAL_STORE_ID = "local";

let ready: Promise<void> | undefined;

export async function ensureTenancy() {
  ready ??= (async () => {
    const db = await database();
    await migrateTenancyV1(db);
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  await ready;
}

const ensured = new Set<string>();

/** Each account gets one deterministic store, created lazily with its own seeded menu. */
export async function ensureStoreForUser(userId: string): Promise<string> {
  const storeId = userId ? storeIdForUser(userId) : LOCAL_STORE_ID;
  if (ensured.has(storeId)) return storeId;
  const db = await database();
  await db.execute({
    sql: `INSERT INTO stores(id,user_id,name,city,opening_time,closing_time,created_at)
          VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
    args: [storeId, userId, "Warung saya", "", "07:00", "21:00", new Date().toISOString()],
  });
  const hasMenu = await db.execute({ sql: "SELECT 1 FROM store_menu_items WHERE store_id=? LIMIT 1", args: [storeId] });
  if (!hasMenu.rows.length) {
    await db.batch(SEED_MENU.map((item, position) => ({
      sql: `INSERT OR IGNORE INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position,active,archived_at)
            SELECT ?,?,?,?,?,?,?,?,1,'' WHERE NOT EXISTS (SELECT 1 FROM store_menu_items WHERE store_id=?)`,
      args: [storeId, item.id, userId, item.name, item.price, item.category, JSON.stringify(item.aliases), position, storeId],
    })), "write");
  }
  ensured.add(storeId);
  return storeId;
}

/** Resolve a store context for an already-authenticated user id (avoids a second session DB lookup). */
export async function storeContextForUserId(userId: string): Promise<StoreContext> {
  await ensureTenancy();
  const storeId = await ensureStoreForUser(userId);
  return { storeId, userId };
}

/** Requires a valid session (when auth is configured) and resolves its store on the server. */
export async function resolveStoreContext(request: Request): Promise<StoreContext> {
  const user = await requireSession(request);
  return storeContextForUserId(user?.id ?? "");
}

/** Fallback context for auth-disabled local tests/scripts only. */
export async function localStoreContext(): Promise<StoreContext> {
  await ensureTenancy();
  const storeId = await ensureStoreForUser("");
  return { storeId, userId: "" };
}
