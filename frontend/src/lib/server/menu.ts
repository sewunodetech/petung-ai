import "server-only";
import type { MenuItem } from "../api/types";
import { database } from "./db";

const CACHE_MS = 30_000;
let cached: { items: MenuItem[]; expiresAt: number } | undefined;
let loading: Promise<MenuItem[]> | undefined;

// Share one query across concurrent requests. Direct database edits become
// visible within 30 seconds. Checkout always asks for current database prices.
export function getMenu({ fresh = false } = {}): Promise<MenuItem[]> {
  if (!fresh && cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.items);
  loading ??= loadMenu().then((items) => {
    cached = { items, expiresAt: Date.now() + CACHE_MS };
    return items;
  }).finally(() => { loading = undefined; });
  return loading;
}

async function loadMenu(): Promise<MenuItem[]> {
  const db = await database();
  const result = await db.execute("SELECT id,name,price,category,aliases FROM menu_items ORDER BY position,id");
  return result.rows.map((row) => ({
    id: String(row.id), name: String(row.name), price: Number(row.price),
    category: row.category as MenuItem["category"], aliases: JSON.parse(String(row.aliases)),
  }));
}
