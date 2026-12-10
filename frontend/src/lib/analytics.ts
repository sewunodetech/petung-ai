import type { LineItem, Transaction, TxSource } from "./api/types";
import { SEED_MENU } from "./menu";
import { localDateKey } from "./business-time";

export type Grain = "day" | "week" | "month";

export interface Period { from: Date; to: Date } // from inclusive, to exclusive

export interface Bucket { key: string; label: string; start: Date; revenue: number; count: number }

export interface MenuRank { name: string; qty: number; revenue: number }

export interface Analytics {
  revenue: number;
  count: number;
  avgTicket: number;
  expenses: number; // belanja modal + operasional + konsumsi karyawan
  profit: number;
  buckets: Bucket[];
  topMenu: MenuRank[];
  byHour: number[]; // 24 slots, count of sales
  revenueByHour: number[];
  payment: { tunai: number; qris: number; other: number };
  sources: Record<TxSource, number>; // count of all transactions by input source
  receiptExpense: number; // expense rupiah captured from photographed nota
}

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function startOfDay(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

function startOfWeek(d: Date) { const x = startOfDay(d); const dow = (x.getDay() + 6) % 7; return addDays(x, -dow); } // Monday
function startOfMonth(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }

function bucketStart(d: Date, g: Grain) { return g === "day" ? startOfDay(d) : g === "week" ? startOfWeek(d) : startOfMonth(d); }
function nextBucket(d: Date, g: Grain) { return g === "day" ? addDays(d, 1) : g === "week" ? addDays(d, 7) : new Date(d.getFullYear(), d.getMonth() + 1, 1); }
function label(d: Date, g: Grain) {
  if (g === "month") return `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Same length window immediately before `p`, for trend comparison. */
export function previousPeriod(p: Period): Period {
  const len = p.to.getTime() - p.from.getTime();
  return { from: new Date(p.from.getTime() - len), to: new Date(p.from) };
}

export function periodDays(p: Period) { return Math.round((p.to.getTime() - p.from.getTime()) / DAY); }

export function autoGrain(p: Period): Grain {
  const d = periodDays(p);
  return d <= 31 ? "day" : d <= 120 ? "week" : "month";
}

/** Sales and expenses that count toward reports (mirrors the server summary rules). */
export function countable(tx: Transaction) {
  return tx.reviewStatus !== "pending" && tx.reviewStatus !== "discarded";
}

export function inPeriod(tx: Transaction, p: Period) {
  const t = Date.parse(tx.at);
  return t >= p.from.getTime() && t < p.to.getTime();
}

export function analyze(all: Transaction[], p: Period, grain: Grain): Analytics {
  const txs = all.filter((t) => countable(t) && inPeriod(t, p));
  const sales = txs.filter((t) => t.type === "sale");
  const revenue = sales.reduce((s, t) => s + t.total, 0);
  const expenses = txs.filter((t) => t.type !== "sale").reduce((s, t) => s + t.total, 0);

  const buckets: Bucket[] = [];
  const index = new Map<string, Bucket>();
  for (let d = bucketStart(p.from, grain); d < p.to; d = nextBucket(d, grain)) {
    const b = { key: localDateKey(d), label: label(d, grain), start: d, revenue: 0, count: 0 };
    buckets.push(b); index.set(b.key, b);
  }

  const menu = new Map<string, MenuRank>();
  const byHour = Array(24).fill(0) as number[];
  const revenueByHour = Array(24).fill(0) as number[];
  const payment = { tunai: 0, qris: 0, other: 0 };
  for (const t of sales) {
    const at = new Date(t.at);
    const b = index.get(localDateKey(bucketStart(at, grain)));
    if (b) { b.revenue += t.total; b.count += 1; }
    byHour[at.getHours()] += 1;
    revenueByHour[at.getHours()] += t.total;
    if (t.paymentMethod === "tunai") payment.tunai += t.total;
    else if (t.paymentMethod === "qris") payment.qris += t.total;
    else payment.other += t.total;
    for (const it of t.items) {
      const key = it.menuId || it.name.toLowerCase();
      const row = menu.get(key) ?? { name: it.name, qty: 0, revenue: 0 };
      row.qty += it.qty; row.revenue += it.qty * it.price;
      menu.set(key, row);
    }
  }

  const sources: Record<TxSource, number> = { kasir: 0, voice: 0, receipt: 0, manual: 0 };
  for (const t of txs) sources[t.source] += 1;
  const receiptExpense = txs.filter((t) => t.source === "receipt").reduce((s, t) => s + t.total, 0);

  return {
    revenue, count: sales.length, avgTicket: sales.length ? revenue / sales.length : 0,
    expenses, profit: revenue - expenses, buckets,
    topMenu: [...menu.values()].sort((a, b) => b.revenue - a.revenue),
    byHour, revenueByHour, payment, sources, receiptExpense,
  };
}

/** Percent change; null when there is no base to compare against. */
export function delta(now: number, before: number): number | null {
  if (!before) return null;
  return ((now - before) / before) * 100;
}

/* ------------------------------------------------------------------ */
/* DEMO DATASET — contoh warung nasi padang, BUKAN data asli.          */
/* Dipakai hanya saat data nyata masih sedikit, selalu diberi label.   */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

const menuById = new Map(SEED_MENU.map((m) => [m.id, m]));
const line = (id: string, qty: number): LineItem => { const m = menuById.get(id)!; return { menuId: id, name: m.name, qty, price: m.price }; };

/** Lunch peak 11–13, smaller dinner peak 18–19. Weights per hour 07..21. */
const HOUR_WEIGHT = [2, 3, 4, 6, 14, 18, 13, 6, 4, 4, 6, 10, 9, 6, 3];
const LAUK: [string, number][] = [["rendang", 22], ["ayam-pop", 20], ["ayam-gulai", 12], ["ayam-bakar", 10], ["dendeng", 9], ["gulai-ikan", 9], ["telur-balado", 10], ["tunjang", 5], ["telur-dadar", 3]];
const SIDES: [string, number][] = [["perkedel", 30], ["daun-singkong", 25], ["gulai-nangka", 20], ["kerupuk", 15], ["kuah-gulai", 10]];
const DRINKS: [string, number][] = [["es-teh", 45], ["teh-hangat", 20], ["es-jeruk", 20], ["air-mineral", 15]];
const BELANJA = [["Daging sapi", "kg", 135000], ["Ayam potong", "ekor", 42000], ["Beras", "kg", 14500], ["Cabai merah", "kg", 52000], ["Santan", "liter", 22000], ["Ikan tongkol", "kg", 38000], ["Telur", "kg", 29000]] as const;

function pick<T>(r: () => number, list: [T, number][]): T {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of list) { x -= w; if (x <= 0) return v; }
  return list[0][0];
}

/** Deterministic ~120 days of sales, nota belanja and operasional ending at `now`. */
export interface DemoOptions { seed?: number; scale?: number; qris?: number }

/** Per-warung demo variety: seed picks the dataset, scale the traffic, qris the cashless share. */
export function demoOptionsFor(seed: number): DemoOptions {
  if (seed === 20251206) return { seed };
  const r = rng(seed);
  return { seed, scale: 0.45 + r() * 0.9, qris: -0.15 + r() * 0.4 };
}

export function demoTransactions(now = new Date(), days = 120, opts: DemoOptions = {}): Transaction[] {
  const r = rng(opts.seed ?? 20251206);
  const scale = opts.scale ?? 1;
  const qrisBias = opts.qris ?? 0;
  const out: Transaction[] = [];
  let n = 0;
  const tag = (opts.seed ?? 20251206).toString(36).slice(-3);
  const id = () => `demo${tag}${(n++).toString(16).padStart(8, "0")}`;
  const hours = HOUR_WEIGHT.map((w, i) => [7 + i, w] as [number, number]);
  for (let d = days; d >= 0; d--) {
    const day = startOfDay(addDays(now, -d));
    const dow = day.getDay();
    const weekend = dow === 0 || dow === 6;
    const growth = 1 + (days - d) / days * 0.18; // gentle upward trend after adopting Petung
    let orders = Math.round(((weekend ? 52 : 40) + r() * 14) * growth * scale);
    if (dow === 5) orders = Math.round(orders * 0.85); // Jumat siang lebih sepi
    for (let i = 0; i < orders; i++) {
      const at = new Date(day);
      at.setHours(pick(r, hours), Math.floor(r() * 60), Math.floor(r() * 60));
      if (at > now) continue;
      const pax = r() < 0.6 ? 1 : r() < 0.7 ? 2 : 3 + Math.floor(r() * 3);
      const items: LineItem[] = [line("nasi", pax), line(pick(r, LAUK), pax)];
      if (r() < 0.35) items.push(line(pick(r, LAUK), Math.max(1, pax - 1)));
      if (r() < 0.55) items.push(line(pick(r, SIDES), 1 + Math.floor(r() * pax)));
      if (r() < 0.75) items.push(line(pick(r, DRINKS), pax));
      const total = items.reduce((s, it) => s + it.qty * it.price, 0);
      const src = r();
      out.push({
        id: id(), createdAt: at.toISOString(), type: "sale", at: at.toISOString(), items, total,
        source: src < 0.52 ? "voice" : src < 0.95 ? "kasir" : "manual",
        paymentMethod: r() < 0.38 + qrisBias + (days - d) / days * 0.12 ? "qris" : "tunai",
        isDemo: true,
      });
    }
    // Belanja pasar pagi, difoto notanya
    if (dow !== 0 && day <= now) {
      const at = new Date(day); at.setHours(6, 10 + Math.floor(r() * 30));
      const items = BELANJA.filter(() => r() < 0.6).map(([name, unit, price]) => ({ name, unit, qty: Math.round((1 + r() * 6) * 2) / 2, price }));
      if (items.length) out.push({ id: id(), createdAt: at.toISOString(), type: "belanja_modal", at: at.toISOString(), items, total: Math.round(items.reduce((s, it) => s + it.qty * it.price, 0)), source: r() < 0.8 ? "receipt" : "voice", isDemo: true });
      const meal = new Date(day); meal.setHours(15, 30);
      out.push({ id: id(), createdAt: meal.toISOString(), type: "staff_meal", at: meal.toISOString(), items: [line("nasi", 3), line("ayam-gulai", 3)], total: 63000, source: "voice", isDemo: true });
    }
    if (day.getDate() === 1 || day.getDate() === 15) {
      const at = new Date(day); at.setHours(9);
      out.push({ id: id(), createdAt: at.toISOString(), type: "operasional", at: at.toISOString(), items: [{ name: day.getDate() === 1 ? "Gas elpiji & listrik" : "Gaji karyawan", qty: 1, price: day.getDate() === 1 ? 650000 : 900000 }], total: day.getDate() === 1 ? 650000 : 900000, source: "manual", isDemo: true });
    }
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
