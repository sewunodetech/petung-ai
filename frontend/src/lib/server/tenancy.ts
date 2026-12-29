import "server-only";
import { SEED_MENU } from "../menu";
import { requireSession } from "./auth";
import { database } from "./db";
import { storeIdForUser } from "./ids";
import { migrateMenuSeedV1 } from "./migrations/menu-seed-v1";
import { migrateTenancyV1 } from "./migrations/tenancy-v1";
import { serializeWrite } from "./write-queue";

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
    await migrateMenuSeedV1(db);
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  await ready;
}

const ensured = new Set<string>();

/** Test helper to simulate a fresh server process after the store cache is populated. */
export function resetTenancyRuntimeCache() {
  ensured.clear();
}

/** Each account gets one deterministic store, created lazily with its own seeded menu. */
export async function ensureStoreForUser(userId: string): Promise<string> {
  const storeId = userId ? storeIdForUser(userId) : LOCAL_STORE_ID;
  if (ensured.has(storeId)) return storeId;
  await ensureTenancy();
  const db = await database();
  await serializeWrite(async () => {
    const tx = await db.transaction("write");
    try {
      await tx.execute({
        sql: `INSERT INTO stores(id,user_id,name,city,opening_time,closing_time,created_at)
              VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
        args: [storeId, userId, "Warung saya", "", "07:00", "21:00", new Date().toISOString()],
      });
      const seeded = await tx.execute({ sql: "SELECT 1 FROM store_menu_seeds WHERE store_id=? LIMIT 1", args: [storeId] });
      if (!seeded.rows.length) {
        const hasMenu = await tx.execute({ sql: "SELECT 1 FROM store_menu_items WHERE store_id=? LIMIT 1", args: [storeId] });
        if (!hasMenu.rows.length) {
          for (let position = 0; position < SEED_MENU.length; position++) {
            const item = SEED_MENU[position];
            await tx.execute({
              sql: `INSERT OR IGNORE INTO store_menu_items(store_id,id,user_id,name,price,category,aliases,position,active,archived_at)
                    VALUES (?,?,?,?,?,?,?,?,1,'')`,
              args: [storeId, item.id, userId, item.name, item.price, item.category, JSON.stringify(item.aliases), position],
            });
          }
        }
        await tx.execute({
          sql: "INSERT OR IGNORE INTO store_menu_seeds(store_id, seeded_at) VALUES (?,?)",
          args: [storeId, new Date().toISOString()],
        });
      }
      await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch {}
      const after = await db.execute({ sql: "SELECT 1 FROM store_menu_seeds WHERE store_id=? LIMIT 1", args: [storeId] }).catch(() => null);
      if (!after?.rows.length) throw error;
    } finally {
      tx.close();
    }
  });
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
