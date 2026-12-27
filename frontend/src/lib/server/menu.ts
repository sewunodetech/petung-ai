import "server-only";
import type { MenuItem } from "../api/types";
import { database } from "./db";
import type { StoreContext } from "./tenancy";
import { validateMenuCatalog } from "./validation";

const CACHE_MS = 30_000;
interface StoreCache {
  cached?: { all: MenuItem[]; active: MenuItem[]; expiresAt: number };
  allLoading?: Promise<MenuItem[]>;
  activeLoading?: Promise<MenuItem[]>;
}
const stores = new Map<string, StoreCache>();

function state(storeId: string): StoreCache {
  let entry = stores.get(storeId);
  if (!entry) {
    entry = {};
    stores.set(storeId, entry);
  }
  return entry;
}

function storeCache(storeId: string, items: MenuItem[]) {
  const active = items.filter((item) => item.active !== false);
  state(storeId).cached = { all: items, active, expiresAt: Date.now() + CACHE_MS };
  return items;
}

// Share one query per store across concurrent requests. Direct database edits become
// visible within 30 seconds. Checkout always asks for current database prices.
export function getMenu(ctx: StoreContext, { fresh = false, includeArchived = false } = {}): Promise<MenuItem[]> {
  const entry = state(ctx.storeId);
  if (!fresh && entry.cached && Date.now() < entry.cached.expiresAt) {
    return Promise.resolve(includeArchived ? entry.cached.all : entry.cached.active);
  }
  const loadAll = (entry.allLoading ??= loadMenu(ctx.storeId).then((items) => {
    storeCache(ctx.storeId, items);
    return items;
  }).finally(() => { entry.allLoading = undefined; }));
  if (includeArchived) return loadAll;
  entry.activeLoading ??= loadAll.then(() => entry.cached!.active).finally(() => { entry.activeLoading = undefined; });
  return entry.activeLoading;
}

export async function replaceMenu(ctx: StoreContext, rawItems: unknown): Promise<MenuItem[]> {
  const items = validateMenuCatalog(rawItems);
  const db = await database();
  const tx = await db.transaction("write");
  try {
    await tx.execute({ sql: "DELETE FROM store_menu_items WHERE store_id=?", args: [ctx.storeId] });
    for (let position = 0; position < items.length; position++) {
      const item = items[position];
      await tx.execute({
        sql: `INSERT INTO store_menu_items
          (store_id,id,user_id,name,price,category,aliases,position,active,archived_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
        args: [
          ctx.storeId, item.id, ctx.userId, item.name, item.price, item.category,
          JSON.stringify(item.aliases), position, item.active === false ? 0 : 1, item.archivedAt ?? "",
        ],
      });
    }
    await tx.commit();
  } finally {
    tx.close();
  }
  storeCache(ctx.storeId, items);
  return items;
}

async function loadMenu(storeId: string): Promise<MenuItem[]> {
  const db = await database();
  const result = await db.execute({
    sql: "SELECT id,name,price,category,aliases,active,archived_at FROM store_menu_items WHERE store_id=? ORDER BY position,id",
    args: [storeId],
  });
  return result.rows.map((row) => {
    const active = row.active === undefined || row.active === null ? true : Number(row.active) !== 0;
    const archivedAt = row.archived_at ? String(row.archived_at) : "";
    return {
      id: String(row.id), name: String(row.name), price: Number(row.price),
      category: row.category as MenuItem["category"], aliases: JSON.parse(String(row.aliases)),
      active, ...(archivedAt ? { archivedAt } : {}),
    };
  });
}
