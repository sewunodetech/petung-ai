import type { LineItem, MenuItem, ParsedOrder } from "./api/types";

const NUM_WORDS: Record<string, number> = {
  setengah: 0.5, stengah: 0.5,
  se: 1, satu: 1, siji: 1, sa: 1,
  seporsi: 1, segelas: 1, sebungkus: 1, sepiring: 1, sebiji: 1, sepotong: 1, sebotol: 1, semangkok: 1, semangkuk: 1,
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
  "dan", "sama", "terus", "lalu", "pakai", "pake", "ya", "mas", "mbak", "bu", "pak", "bang", "kak", "om", "tante",
  "tolong", "minta", "pesan", "pesen", "beli", "order",
  "porsi", "bungkus", "piring", "gelas", "biji", "buah", "potong", "botol", "mangkok", "mangkuk", "cup",
  "jual", "laku", "lagi", "tambah", "nambah", "ekstra", "extra",
  "makan", "sini", "dibungkus", "bawa", "pulang", "aja", "saja", "nggih", "yang", "untuk", "buat",
  "karyawan", "konsumsi", "staf", "staff", "pegawai", "anak", "catat", "tadi", "habis", "ada", "x", "kali", "dong",
  "deh", "nih", "nya", "yaa", "oke", "ok", "mau", "jadi", "total", "semua", "itu", "ini",
]);

const STAFF_HINTS = ["karyawan", "konsumsi", "pegawai", "staf", "staff", "makan anak"];

function baseNumber(tok: string): number | null {
  if (/^\d{1,3}([.,]5)?$/.test(tok)) {
    const parsed = Number(tok.replace(",", "."));
    return parsed > 0 && parsed <= 1000 ? parsed : null;
  }
  return NUM_WORDS[tok] ?? null;
}

/** Reads a simple or compound Indonesian number starting at toks[i], e.g. "dua belas", "dua puluh lima", "satu setengah". */
function readNumber(toks: string[], i: number): { value: number; length: number } | null {
  const first = baseNumber(toks[i]);
  if (first === null) return null;
  const next = toks[i + 1];
  if (first >= 2 && first <= 9 && next === "belas") {
    return { value: 10 + first, length: 2 };
  }
  if (first >= 2 && first <= 9 && next === "puluh") {
    const unit = i + 2 < toks.length ? baseNumber(toks[i + 2]) : null;
    if (unit !== null && unit >= 1 && unit <= 9 && Number.isInteger(unit)) {
      return { value: first * 10 + unit, length: 3 };
    }
    return { value: first * 10, length: 2 };
  }
  if (Number.isInteger(first) && (next === "setengah" || next === "stengah")) {
    return { value: first + 0.5, length: 2 };
  }
  return { value: first, length: 1 };
}

function stripClitic(token: string) {
  if (token.length >= 5 && token.endsWith("nya")) return token.slice(0, -3);
  if (token.length >= 5 && token.endsWith("ku")) return token.slice(0, -2);
  return token;
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    edits++;
    if (edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/(\d+)\s*x\b/g, "$1")
    .replace(/(\d+)[.,]5\b/g, "$1.5")
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Rule-based Indonesian order parser used for instant Kasir matching, mock API,
 * and offline/AI fallback. Handles prefix ("dua nasi"), postfix ("nasi 2"),
 * mixed styles ("nasi 2 sama 1 es teh"), clitics ("rendangnya 2"), fractions
 * ("nasi setengah"), compound numbers ("es teh dua belas"), and 1-char typos.
 */
export function parseOrderText(text: string, menu: MenuItem[]): ParsedOrder {
  const toks = normalize(text);
  const lower = text.toLowerCase();
  const kind = STAFF_HINTS.some((h) => lower.includes(h)) ? "staff_meal" : "sale";

  const aliases = menu
    .flatMap((m) => {
      const candidates = new Set<string>([
        normalize(m.name).join(" "),
        ...m.aliases.map((a) => normalize(a).join(" ")),
      ]);
      return [...candidates].filter(Boolean).map((a) => ({ m, parts: a.split(" ") }));
    })
    .sort((a, b) => b.parts.length - a.parts.length);

  const matchAliasAt = (index: number) => {
    const exact = aliases.find(({ parts }) =>
      parts.every((p, k) => {
        const tok = toks[index + k];
        return tok !== undefined && (tok === p || stripClitic(tok) === p);
      }),
    );
    if (exact) return exact;
    return aliases.find(({ parts }) =>
      parts.every((p, k) => {
        const tok = toks[index + k];
        if (!tok) return false;
        const clean = stripClitic(tok);
        if (clean === p) return true;
        return p.length >= 5 && clean.length >= 5 && editDistanceAtMostOne(clean, p);
      }),
    );
  };

  const qty = new Map<string, number>();
  const order: string[] = [];
  const unmatched: string[] = [];
  let pending: number | null = null;

  const add = (m: MenuItem, n: number) => {
    if (!qty.has(m.id)) order.push(m.id);
    qty.set(m.id, Math.round(((qty.get(m.id) ?? 0) + n) * 100) / 100);
  };

  for (let i = 0; i < toks.length; ) {
    const num = readNumber(toks, i);
    if (num !== null) {
      pending = num.value;
      i += num.length;
      continue;
    }
    const hit = matchAliasAt(i);
    if (hit) {
      i += hit.parts.length;
      let q: number | null = pending;
      if (q === null && i < toks.length) {
        const nextNum = readNumber(toks, i);
        if (nextNum !== null) {
          q = nextNum.value;
          i += nextNum.length;
        }
      }
      add(hit.m, q ?? 1);
      pending = null;
      continue;
    }
    if (!STOP.has(toks[i]) && !STOP.has(stripClitic(toks[i]))) {
      unmatched.push(toks[i]);
    }
    i++;
  }

  const items: LineItem[] = order.map((id) => {
    const m = menu.find((x) => x.id === id)!;
    return { menuId: m.id, name: m.name, qty: qty.get(id)!, price: m.price };
  });
  return { kind, items, unmatched, total: Math.round(items.reduce((sum, item) => sum + item.qty * item.price, 0)) };
}
