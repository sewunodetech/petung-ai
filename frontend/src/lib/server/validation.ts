import type { LineItem, MenuItem, NewTransaction, Transaction, TxSource, TxType } from "../api/types";
import { redactPii } from "../redact";
import { ApiError, fields, object } from "./http";

export const txTypes = ["sale", "staff_meal", "belanja_modal", "operasional"] as const;
const sources = ["kasir", "voice", "receipt", "manual"];
export const txFields = [
  "type", "at", "items", "total", "source", "note", "transcript", "paymentMethod",
  "reviewStatus", "unmatched", "isDemo", "batchId", "batchSummary", "catalog",
];

export function text(value: unknown, max: number, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== "string" || Buffer.byteLength(value) > max) {
    throw new ApiError(400, "teks tidak valid atau terlalu panjang");
  }
  return value;
}

// Preserve nanoseconds in SQL ordering while JavaScript handles the UTC conversion.
export function timeKey(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  const date = new Date(value);
  if (!match || !Number.isFinite(date.getTime())) throw new ApiError(400, "waktu harus ISO 8601");
  const [, year, month, day, hour, minute, second, fraction = ""] = match;
  const leap = +year % 4 === 0 && (+year % 100 !== 0 || +year % 400 === 0);
  const maxDay = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+month - 1];
  if (+month < 1 || +month > 12 || +day < 1 || +day > maxDay || +hour > 23 || +minute > 59 || +second > 59) {
    throw new ApiError(400, "waktu tidak valid");
  }
  return date.toISOString().slice(0, 19) + "." + fraction.padEnd(9, "0") + "Z";
}

export function normalizeItems(value: unknown, menuItems: MenuItem[], canonical = false): { items: LineItem[]; total: number } {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new ApiError(400, "items harus berisi 1..100 baris");
  }
  const items = value.map((raw) => {
    const row = object(raw);
    fields(row, ["menuId", "name", "qty", "unit", "price"]);
    const menuId = text(row.menuId, 200, "");
    const menu = menuItems.find((item) => item.id === menuId);
    if ((menuId || canonical) && !menu) throw new ApiError(400, "menuId tidak dikenal");
    const name = menu?.name ?? text(row.name, 200);
    const price = menu?.price ?? row.price;
    const qty = row.qty;
    const unit = text(row.unit, 32, "");
    if (!name.trim() || typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > 100000 ||
      typeof price !== "number" || !Number.isInteger(price) || price < 0 || price > 1e9) {
      throw new ApiError(400, "nama, qty, atau harga item tidak valid");
    }
    return { ...(menuId ? { menuId } : {}), name, qty, ...(unit ? { unit } : {}), price };
  });
  const total = items.reduce((sum, item) => sum + item.qty * item.price, 0);
  if (total > 1e12) throw new ApiError(400, "total terlalu besar");
  return { items, total: Math.round(total) };
}

export function validateCatalog(value: unknown): MenuItem[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) throw new ApiError(400, "catalog harus berisi 1..200 menu aktif");
  const seen = new Set<string>();
  return value.map((raw) => {
    const row = object(raw);
    fields(row, ["id", "name", "price", "category", "aliases", "active", "archivedAt"]);
    const id = text(row.id, 100);
    const name = text(row.name, 200);
    if (!id.trim() || !name.trim() || seen.has(id) || row.active === false || row.archivedAt !== undefined) {
      throw new ApiError(400, "catalog aktif tidak valid");
    }
    seen.add(id);
    if (typeof row.price !== "number" || !Number.isInteger(row.price) || row.price < 0 || row.price > 1e9) {
      throw new ApiError(400, "harga catalog tidak valid");
    }
    if (!['nasi', 'lauk', 'sayur', 'minuman', 'tambahan'].includes(String(row.category))) {
      throw new ApiError(400, "kategori catalog tidak valid");
    }
    if (!Array.isArray(row.aliases) || row.aliases.length > 50 || row.aliases.some((alias) => !text(alias, 100).trim())) {
      throw new ApiError(400, "alias catalog tidak valid");
    }
    return {
      id, name, price: row.price, category: row.category as MenuItem["category"],
      aliases: row.aliases.map((alias) => text(alias, 100)), active: true,
    };
  });
}

export function validateMenuCatalog(value: unknown): MenuItem[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) throw new ApiError(400, "menu harus berisi 1..200 item");
  const seen = new Set<string>();
  return value.map((raw) => {
    const row = object(raw);
    fields(row, ["id", "name", "price", "category", "aliases", "active", "archivedAt"]);
    const id = text(row.id, 100);
    const name = text(row.name, 200);
    if (!id.trim() || !name.trim() || seen.has(id)) throw new ApiError(400, "item menu tidak valid atau id duplikat");
    seen.add(id);
    if (typeof row.price !== "number" || !Number.isInteger(row.price) || row.price < 0 || row.price > 1e9) {
      throw new ApiError(400, "harga menu tidak valid");
    }
    if (!["nasi", "lauk", "sayur", "minuman", "tambahan"].includes(String(row.category))) {
      throw new ApiError(400, "kategori menu tidak valid");
    }
    if (row.active !== undefined && typeof row.active !== "boolean") throw new ApiError(400, "status active menu tidak valid");
    const archivedAt = row.archivedAt === undefined ? "" : text(row.archivedAt, 64);
    const rawAliases = row.aliases === undefined ? [] : row.aliases;
    if (!Array.isArray(rawAliases) || rawAliases.length > 50) throw new ApiError(400, "alias menu tidak valid");
    const aliases = Array.from(new Set(rawAliases.map((alias) => text(alias, 100).trim().toLowerCase()).filter(Boolean)));
    const active = row.active !== false;
    return {
      id: id.trim(),
      name: name.trim(),
      price: row.price,
      category: row.category as MenuItem["category"],
      aliases,
      active,
      ...(!active && archivedAt ? { archivedAt } : {}),
    };
  });
}

export function validateTransaction(raw: Record<string, unknown>, menu: MenuItem[], savedItems?: LineItem[]): NewTransaction & { total: number } {
  fields(raw, txFields);
  if (!txTypes.includes(raw.type as TxType)) throw new ApiError(400, "type tidak valid");
  if (!sources.includes(raw.source as string)) throw new ApiError(400, "source tidak valid");
  const at = text(raw.at, 64);
  timeKey(at);
  const note = text(raw.note, 4000, "");
  const transcript = redactPii(text(raw.transcript, 16000, ""));
  const paymentMethod = text(raw.paymentMethod, 16, "");
  if (paymentMethod && paymentMethod !== "tunai" && paymentMethod !== "qris") throw new ApiError(400, "paymentMethod tidak valid");
  const reviewStatus = text(raw.reviewStatus, 16, "");
  if (reviewStatus && !["pending", "confirmed", "discarded"].includes(reviewStatus)) throw new ApiError(400, "reviewStatus tidak valid");
  const batchId = text(raw.batchId, 100, "");
  const batchSummary = text(raw.batchSummary, 1000, "");
  const unmatched = raw.unmatched === undefined ? [] : raw.unmatched;
  if (!Array.isArray(unmatched) || unmatched.length > 100) throw new ApiError(400, "unmatched tidak valid");
  const unmatchedText = unmatched.map((entry) => text(entry, 1000));
  if (raw.isDemo !== undefined && typeof raw.isDemo !== "boolean") throw new ApiError(400, "isDemo tidak valid");
  const catalog = raw.catalog === undefined ? [] : validateCatalog(raw.catalog);
  if (catalog.length && !["voice", "kasir", "manual"].includes(String(raw.source))) {
    throw new ApiError(400, "catalog snapshot tidak didukung untuk source ini");
  }
  const canonicalMenu = catalog.length ? catalog : menu;
  // Metadata edits preserve the original transaction's historical line items.
  const { items, total } = savedItems
    ? { items: savedItems, total: Math.round(savedItems.reduce((sum, item) => sum + item.qty * item.price, 0)) }
    : normalizeItems(raw.items, canonicalMenu);
  return {
    type: raw.type as TxType, at, items, total, source: raw.source as TxSource,
    ...(note ? { note } : {}), ...(transcript ? { transcript } : {}),
    ...(paymentMethod ? { paymentMethod: paymentMethod as Transaction["paymentMethod"] } : {}),
    ...(reviewStatus ? { reviewStatus: reviewStatus as Transaction["reviewStatus"] } : {}),
    ...(unmatchedText.length ? { unmatched: unmatchedText } : {}),
    ...(raw.isDemo ? { isDemo: true } : {}), ...(batchId ? { batchId } : {}),
    ...(batchSummary ? { batchSummary } : {}), ...(catalog.length ? { catalog } : {}),
  };
}
