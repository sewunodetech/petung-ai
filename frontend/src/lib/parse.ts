import type { LineItem, MenuItem, ParsedOrder } from "./api/types";
import { filterUnmatchedFoodItems, isChatterToken } from "./unmatched";

const NUM_WORDS: Record<string, number> = {
  // Pecahan (ID + Jawa)
  setengah: 0.5, stengah: 0.5, separo: 0.5, separuh: 0.5, sakparo: 0.5, sakparuh: 0.5,
  // 1..10 (ID + Jawa Ngoko + Jawa Krama)
  se: 1, satu: 1, siji: 1, sa: 1, sak: 1, setunggal: 1, tunggal: 1,
  seporsi: 1, segelas: 1, sebungkus: 1, sepiring: 1, sebiji: 1, sepotong: 1, sebotol: 1, semangkok: 1, semangkuk: 1,
  sakporsi: 1, sakgelas: 1, sakbungkus: 1, sakpiring: 1,
  dua: 2, loro: 2, kalih: 2, kaleh: 2,
  tiga: 3, telu: 3, tigo: 3,
  empat: 4, papat: 4, pat: 4, sekawan: 4, kawan: 4,
  lima: 5, limo: 5, gangsal: 5,
  enam: 6, enem: 6, nem: 6,
  tujuh: 7, pitu: 7,
  delapan: 8, wolu: 8,
  sembilan: 9, songo: 9, sanga: 9,
  sepuluh: 10, sedasa: 10, sedoso: 10,
  // Belasan (ID + Jawa)
  sebelas: 11, sewelas: 11, suwelas: 11, solas: 11,
  selusin: 12, rolas: 12,
  telulas: 13, tigowelas: 13,
  patbelas: 14, kawanwelas: 14,
  limalas: 15, limolas: 15,
  nembelas: 16,
  pitulas: 17,
  wolulas: 18,
  sangalas: 19, songolas: 19,
  // Likuran & Puluhan khusus Jawa (20..90)
  rongpuluh: 20,
  selikur: 21,
  rolikur: 22,
  telulikur: 23, tigalikur: 23,
  patlikur: 24,
  selawe: 25, slawe: 25,
  nemlikur: 26,
  pitulikur: 27,
  wolulikur: 28,
  sangalikur: 29, songolikur: 29,
  telungpuluh: 30,
  patangpuluh: 40,
  seket: 50,
  sewidak: 60, suwidak: 60, swidak: 60,
  pitungpuluh: 70,
  wolungpuluh: 80,
  sangangpuluh: 90, songongpuluh: 90,
};

/** Javanese multiplier stems used before "puluh" or "dasa/doso" (e.g. "rong puluh", "telung puluh", "kalih dasa"). */
const JAVA_TENS_PREFIX: Record<string, number> = {
  rong: 2, kalih: 2, kaleh: 2,
  telung: 3, tigang: 3,
  patang: 4, kawan: 4, sekawan: 4,
  limang: 5, gangsal: 5,
  nem: 6, enem: 6,
  pitung: 7,
  wolung: 8,
  sangang: 9, songong: 9,
};

const STAFF_HINTS = ["karyawan", "konsumsi", "pegawai", "staf", "staff", "makan anak"];
const NEGATION_WORDS = new Set(["gak", "ga", "nggak", "ngga", "enggak", "tidak", "tak", "ora", "ra", "mboten", "boten"]);
const CANCEL_COMPLEMENTS = new Set(["jadi", "sido", "sios"]);
const CORRECTION_WORDS = new Set(["maksudnya", "ralat", "koreksi", "kliru", "keliru"]);

function baseNumber(tok: string): number | null {
  if (/^\d{1,3}([.,]5)?$/.test(tok)) {
    const parsed = Number(tok.replace(",", "."));
    return parsed > 0 && parsed <= 1000 ? parsed : null;
  }
  return NUM_WORDS[tok] ?? null;
}

/** Reads a simple or compound Indonesian / Javanese (Ngoko & Krama) number starting at toks[i]. */
function readNumber(toks: string[], i: number): { value: number; length: number } | null {
  const tok = toks[i];
  const next = toks[i + 1];

  // Javanese tens: "rong puluh", "telung puluh lima", "kalih dasa gangsal", "tigang doso"
  const tensStem = JAVA_TENS_PREFIX[tok];
  if (tensStem !== undefined && (next === "puluh" || next === "dasa" || next === "doso")) {
    const unit = i + 2 < toks.length ? baseNumber(toks[i + 2]) : null;
    if (unit !== null && unit >= 1 && unit <= 9 && Number.isInteger(unit)) {
      return { value: tensStem * 10 + unit, length: 3 };
    }
    return { value: tensStem * 10, length: 2 };
  }

  const first = baseNumber(tok);
  if (first === null) return null;

  // Belasan: "dua belas", "tiga welas", "gangsal welas", "sekawan welas"
  if (first >= 2 && first <= 9 && (next === "belas" || next === "welas")) {
    return { value: 10 + first, length: 2 };
  }
  // Indonesian tens: "dua puluh lima"
  if (first >= 2 && first <= 9 && next === "puluh") {
    const unit = i + 2 < toks.length ? baseNumber(toks[i + 2]) : null;
    if (unit !== null && unit >= 1 && unit <= 9 && Number.isInteger(unit)) {
      return { value: first * 10 + unit, length: 3 };
    }
    return { value: first * 10, length: 2 };
  }
  // Javanese standalone tens + unit: "seket lima" (55), "sewidak loro" (62), "rongpuluh siji" (21)
  if (first >= 20 && first <= 90 && first % 10 === 0 && next) {
    const unit = baseNumber(next);
    if (unit !== null && unit >= 1 && unit <= 9 && Number.isInteger(unit)) {
      return { value: first + unit, length: 2 };
    }
  }
  // Half fractions: "satu setengah", "loro separo", "siji karo setengah"
  if (Number.isInteger(first) && (next === "setengah" || next === "stengah" || next === "separo" || next === "separuh")) {
    return { value: first + 0.5, length: 2 };
  }
  if (Number.isInteger(first) && (next === "karo" || next === "lan") && (toks[i + 2] === "setengah" || toks[i + 2] === "separo")) {
    return { value: first + 0.5, length: 3 };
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
  const rawToks = normalize(text);
  // Fix high-frequency STT phonetic typos for 4-letter "nasi" ("masi"/"masinya"/"nasih",
  // and "masih" when followed by "putih" or a quantity, without touching "masih ada").
  const toks = rawToks.map((tok, i) => {
    const base = stripClitic(tok);
    if (base === "masi" || base === "nasih") return "nasi";
    if (base === "masih") {
      const next = rawToks[i + 1];
      if (next === "putih" || (next !== undefined && readNumber(rawToks, i + 1) !== null)) return "nasi";
    }
    return tok;
  });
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
  const replacedInCorrection = new Set<string>();
  let pending: number | null = null;
  let lastMenuId: string | null = null;
  let inCorrection = false;

  const setItem = (m: MenuItem, n: number) => {
    if (!qty.has(m.id)) order.push(m.id);
    if (inCorrection && !replacedInCorrection.has(m.id)) {
      // First mention of an item inside a ralat/koreksi clause replaces its earlier quantity.
      qty.set(m.id, Math.round(n * 100) / 100);
      replacedInCorrection.add(m.id);
    } else {
      qty.set(m.id, Math.round(((qty.get(m.id) ?? 0) + n) * 100) / 100);
    }
    lastMenuId = m.id;
  };

  const removeItem = (id: string | null) => {
    if (!id) return;
    qty.delete(id);
    const idx = order.indexOf(id);
    if (idx >= 0) order.splice(idx, 1);
  };

  for (let i = 0; i < toks.length; ) {
    const tok = toks[i];
    const nextTok = toks[i + 1];

    // Detect cancellation of previous item ("es teh gak jadi", "es teh ora sido", "mboten sios", "batal")
    if ((NEGATION_WORDS.has(tok) && CANCEL_COMPLEMENTS.has(nextTok)) || tok === "batal" || tok === "cancel") {
      removeItem(lastMenuId);
      lastMenuId = null;
      pending = null;
      i += NEGATION_WORDS.has(tok) && CANCEL_COMPLEMENTS.has(nextTok) ? 2 : 1;
      continue;
    }

    // Detect self-correction / restatement boundary ("bukan gitu", "dudu ngono", "sanes ngoten", "maksudnya", "ralat", "kliru")
    if (
      CORRECTION_WORDS.has(tok)
      || (tok === "maksud" && (nextTok === "saya" || nextTok === "aku" || nextTok === "gue" || nextTok === "gw" || nextTok === "kula" || nextTok === "kulo"))
      || ((tok === "bukan" || tok === "dudu" || tok === "sanes") && (nextTok === "gitu" || nextTok === "begitu" || nextTok === "ngono" || nextTok === "ngoten"))
      || (tok === "salah" && i > 0)
    ) {
      inCorrection = true;
      replacedInCorrection.clear();
      pending = null;
      lastMenuId = null;
      i += tok === "maksud" || tok === "bukan" || tok === "dudu" || tok === "sanes" ? 2 : 1;
      continue;
    }

    // Detect item swap ("ganti / gantos ayam bakar" drops the immediately preceding item)
    if (tok === "ganti" || tok === "gantos") {
      removeItem(lastMenuId);
      lastMenuId = null;
      pending = null;
      i++;
      continue;
    }

    // In Javanese Krama, "kalih" between a completed item and another item that already has its own postfix number
    // means "dan/sama" (e.g. "nasi setunggal kalih rendang setunggal"), not "2".
    if (tok === "kalih" && lastMenuId !== null) {
      const nextHit = matchAliasAt(i + 1);
      if (nextHit && readNumber(toks, i + 1 + nextHit.parts.length) !== null) {
        i++;
        continue;
      }
    }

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
      // Look ahead for immediate cancellation ("rendang gak jadi", "rendang ora sido", "mboten sios")
      if (i < toks.length && ((NEGATION_WORDS.has(toks[i]) && CANCEL_COMPLEMENTS.has(toks[i + 1])) || toks[i] === "batal" || toks[i] === "cancel")) {
        removeItem(hit.m.id);
        lastMenuId = null;
        pending = null;
        i += NEGATION_WORDS.has(toks[i]) && CANCEL_COMPLEMENTS.has(toks[i + 1]) ? 2 : 1;
        continue;
      }
      setItem(hit.m, q ?? 1);
      pending = null;
      continue;
    }
    if (!isChatterToken(tok) && !isChatterToken(stripClitic(tok))) {
      unmatched.push(tok);
    }
    i++;
  }

  const items: LineItem[] = order.map((id) => {
    const m = menu.find((x) => x.id === id)!;
    return { menuId: m.id, name: m.name, qty: qty.get(id)!, price: m.price };
  });
  return {
    kind,
    items,
    unmatched: filterUnmatchedFoodItems(unmatched),
    total: Math.round(items.reduce((sum, item) => sum + item.qty * item.price, 0)),
  };
}
