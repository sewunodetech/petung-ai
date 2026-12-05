import "server-only";
import type { MenuItem } from "../api/types";
import { database } from "./db";
import { validateMenuCatalog } from "./validation";

const CACHE_MS = 30_000;
let cached: { all: MenuItem[]; active: MenuItem[]; expiresAt: number } | undefined;
let allLoading: Promise<MenuItem[]> | undefined;
let activeLoading: Promise<MenuItem[]> | undefined;

function storeCache(items: MenuItem[]) {
  const active = items.filter((item) => item.active !== false);
  cached = { all: items, active, expiresAt: Date.now() + CACHE_MS };
  return cached;
}

// Share one query across concurrent requests. Direct database edits become
// visible within 30 seconds. Checkout always asks for current database prices.
export function getMenu({ fresh = false, includeArchived = false } = {}): Promise<MenuItem[]> {
  if (!fresh && cached && Date.now() < cached.expiresAt) {
    return Promise.resolve(includeArchived ? cached.all : cached.active);
  }
  const loadAll = (allLoading ??= loadMenu().then((items) => storeCache(items).all).finally(() => { allLoading = undefined; }));
  if (includeArchived) return loadAll;
  activeLoading ??= loadAll.then(() => cached!.active).finally(() => { activeLoading = undefined; });
  return activeLoading;
}

export async function replaceMenu(rawItems: unknown): Promise<MenuItem[]> {
  const items = validateMenuCatalog(rawItems);
  const db = await database();
  const tx = await db.transaction("write");
  try {
    await tx.execute("DELETE FROM menu_items");
    for (let position = 0; position < items.length; position++) {
      const item = items[position];
      await tx.execute({
        sql: "INSERT INTO menu_items (id,name,price,category,aliases,position,active,archived_at) VALUES (?,?,?,?,?,?,?,?)",
        args: [
          item.id, item.name, item.price, item.category,
          JSON.stringify(item.aliases), position, item.active === false ? 0 : 1, item.archivedAt ?? "",
        ],
      });
    }
    await tx.commit();
  } finally {
    tx.close();
  }
  storeCache(items);
  return items;
}

async function loadMenu(): Promise<MenuItem[]> {
  const db = await database();
  const result = await db.execute("SELECT id,name,price,category,aliases,active,archived_at FROM menu_items ORDER BY position,id");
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
