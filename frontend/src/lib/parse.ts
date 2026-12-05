import type { LineItem, MenuItem, ParsedOrder } from "./api/types";

const NUM_WORDS: Record<string, number> = {
  se: 1, satu: 1, siji: 1, sa: 1,
  dua: 2, loro: 2,
  tiga: 3, telu: 3,
  empat: 4, papat: 4,
  lima: 5, limo: 5,
  enam: 6, enem: 6,
  tujuh: 7, pitu: 7,
  delapan: 8, wolu: 8,
  sembilan: 9, songo: 9,
  sepuluh: 10,
  sebelas: 11,
  selusin: 12,
};

const STOP = new Set([
  "dan", "sama", "terus", "lalu", "pakai", "pake", "ya", "mas", "mbak", "bu", "pak", "tolong", "minta",
  "porsi", "bungkus", "piring", "gelas", "biji", "buah", "potong", "jual", "laku", "lagi", "tambah",
  "makan", "sini", "dibungkus", "aja", "saja", "nggih", "yang", "untuk", "buat", "karyawan", "konsumsi",
  "staf", "staff", "pegawai", "anak", "catat", "tadi", "habis", "ada", "x", "kali", "dong",
]);

const STAFF_HINTS = ["karyawan", "konsumsi", "pegawai", "staf", "staff", "makan anak"];

function toNumber(tok: string): number | null {
  if (/^\d{1,3}$/.test(tok)) return parseInt(tok, 10);
  return NUM_WORDS[tok] ?? null;
}

export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/(\d+)\s*x\b/g, "$1")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Rule-based Indonesian order parser used by the mock API (and as an offline fallback).
 * Handles "nasi 2, rendang 1", "dua nasi satu rendang", "es teh tiga".
 */
export function parseOrderText(text: string, menu: MenuItem[]): ParsedOrder {
  const toks = normalize(text);
  const lower = text.toLowerCase();
  const kind = STAFF_HINTS.some((h) => lower.includes(h)) ? "staff_meal" : "sale";

  const aliases = menu
    .flatMap((m) => m.aliases.map((a) => ({ m, parts: a.split(" ") })))
    .sort((a, b) => b.parts.length - a.parts.length);

  const firstMeaningful = toks.find((t) => !STOP.has(t));
  const prefixMode = firstMeaningful !== undefined && toNumber(firstMeaningful) !== null;

  const qty = new Map<string, number>();
  const order: string[] = [];
  const unmatched: string[] = [];
  let pending: number | null = null;

  const add = (m: MenuItem, n: number) => {
    if (!qty.has(m.id)) order.push(m.id);
    qty.set(m.id, (qty.get(m.id) ?? 0) + n);
  };

  for (let i = 0; i < toks.length; ) {
    const n = toNumber(toks[i]);
    if (n !== null) {
      pending = n;
      i++;
      continue;
    }
    const hit = aliases.find(({ parts }) => parts.every((p, k) => toks[i + k] === p));
    if (hit) {
      i += hit.parts.length;
      let q: number | null = null;
      if (prefixMode) {
        q = pending;
      } else {
        const next = i < toks.length ? toNumber(toks[i]) : null;
        if (next !== null) {
          q = next;
          i++;
        }
      }
      add(hit.m, q ?? 1);
      pending = null;
      continue;
    }
    if (!STOP.has(toks[i])) unmatched.push(toks[i]);
    i++;
  }

  const items: LineItem[] = order.map((id) => {
    const m = menu.find((x) => x.id === id)!;
    return { menuId: m.id, name: m.name, qty: qty.get(id)!, price: m.price };
  });
  return { kind, items, unmatched, total: Math.round(items.reduce((sum, item) => sum + item.qty * item.price, 0)) };
}
