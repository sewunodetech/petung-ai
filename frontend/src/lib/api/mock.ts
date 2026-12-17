import { voiceBatchKeys, voiceEntryKey } from "./voice-submission";
import { SEED_MENU } from "../menu";
import { parseOrderText } from "../parse";
import { sumItems } from "../format";
import { countsInSummary } from "../closing";
import { getActiveCatalog, getCatalog, getStoreProfile, saveCatalog, saveStoreProfile } from "../store";
import { DEFAULT_STORE_ID, type Store, type StoreInput } from "./types";

const STORES_KEY = "petung.mock.stores.v1";
/* Demo warung for the dashboard switcher. The default one is the PWA store (its profile wins). */
const DEMO_STORES: Store[] = [
  { id: DEFAULT_STORE_ID, name: "Nasi Padang Sederhana", city: "Jakarta Selatan", openingTime: "07:00", closingTime: "21:00", createdAt: "2025-01-01T00:00:00.000Z" },
  { id: "w-bu-tini", name: "Warung Bu Tini", city: "Yogyakarta", openingTime: "06:00", closingTime: "15:00", createdAt: "2025-03-01T00:00:00.000Z" },
  { id: "w-kopi-senja", name: "Kedai Kopi Senja", city: "Bandung", openingTime: "10:00", closingTime: "23:00", createdAt: "2025-06-01T00:00:00.000Z" },
];
function mockStores(): Store[] {
  let list = DEMO_STORES;
  try { const raw = localStorage.getItem(STORES_KEY); if (raw) list = JSON.parse(raw); } catch {}
  const prof = getStoreProfile();
  return list.map((s) => (s.id === DEFAULT_STORE_ID && prof.name ? { ...s, name: prof.name, openingTime: prof.openingTime, closingTime: prof.closingTime } : s));
}
function saveMockStores(list: Store[]) { localStorage.setItem(STORES_KEY, JSON.stringify(list)); }
function checkStore(i: StoreInput): StoreInput {
  const name = i.name?.trim();
  if (!name || name.length > 100) throw new Error("Nama warung wajib diisi (maks. 100 karakter)");
  if (!/^\d{2}:\d{2}$/.test(i.openingTime) || !/^\d{2}:\d{2}$/.test(i.closingTime)) throw new Error("Jam harus HH:MM");
  return { name, city: (i.city ?? "").trim().slice(0, 80), openingTime: i.openingTime, closingTime: i.closingTime };
}
import { validateOwnerBatchResult } from "../voice-batches";
import { guessReceiptCategory } from "../receipt";
import type {
  LineItem, NewTransaction, PetungApi, ReceiptResult, Summary, SummaryBucket, SummaryRange, Transaction,
} from "./types";

const KEY = "petung.mock.tx.v1";
const wait = (min: number, max: number) =>
  new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

const uid = () => Math.random().toString(36).slice(2, 10);
const AI_BASE = (process.env.NEXT_PUBLIC_AI_API_URL ?? "").replace(/\/$/, "");

/** deterministic PRNG so seeded history looks the same on every device */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const m = (id: string) => SEED_MENU.find((x) => x.id === id)!;
const li = (id: string, qty: number) => ({ menuId: id, name: m(id).name, qty, price: m(id).price });

function seedHistory(): Transaction[] {
  const r = rng(20261206);
  const out: Omit<Transaction, "createdAt">[] = [];
  const lauk = ["rendang", "ayam-pop", "ayam-gulai", "ayam-bakar", "dendeng", "tunjang", "gulai-ikan", "telur-balado"];
  const sides = ["perkedel", "daun-singkong", "gulai-nangka", "kuah-gulai", "kerupuk"];
  const drinks = ["es-teh", "teh-hangat", "es-jeruk", "air-mineral"];
  const now = new Date();
  for (let d = 13; d >= 0; d--) {
    const day = new Date(now);
    day.setDate(now.getDate() - d);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const orders = d === 0 ? Math.max(8, Math.round((now.getHours() + now.getMinutes() / 60 - 7) * 6)) : (weekend ? 46 : 34) + Math.floor(r() * 12);
    for (let i = 0; i < orders; i++) {
      const t = new Date(day);
      const hour = 8 + Math.floor(r() * 13);
      if (d === 0) {
        // spread today's seeded sales between 07:00 and now
        const start = new Date(day); start.setHours(7, 0, 0, 0);
        const span = Math.max(1, now.getTime() - start.getTime());
        t.setTime(start.getTime() + Math.floor(r() * span));
      } else t.setHours(hour, Math.floor(r() * 60), 0, 0);
      const pax = 1 + Math.floor(r() * 3);
      const items = [li("nasi", pax), li(lauk[Math.floor(r() * lauk.length)], pax)];
      if (r() > 0.4) items.push(li(sides[Math.floor(r() * sides.length)], 1 + Math.floor(r() * 2)));
      if (r() > 0.3) items.push(li(drinks[Math.floor(r() * drinks.length)], pax));
      out.push({
        id: uid(), type: "sale", at: t.toISOString(), items, total: sumItems(items),
        source: r() > 0.5 ? "kasir" : "voice", paymentMethod: r() > 0.55 ? "qris" : "tunai",
        isDemo: true,
      });
    }
    // konsumsi karyawan, siang
    const st = new Date(day); st.setHours(13, 30, 0, 0);
    if (d > 0 || now.getHours() >= 14) {
      const items = [li("nasi", 3), li("gulai-ikan", 2), li("telur-balado", 1), li("daun-singkong", 3)];
      out.push({ id: uid(), type: "staff_meal", at: st.toISOString(), items, total: sumItems(items), source: "voice", note: "Makan siang 3 karyawan", isDemo: true });
    }
    // belanja pasar pagi
    const pg = new Date(day); pg.setHours(5, 30, 0, 0);
    const daging = 2 + Math.floor(r() * 2);
    const bel = [
      { name: "Daging sapi", qty: daging, unit: "kg", price: 135000 },
      { name: "Ayam potong", qty: 4, unit: "ekor", price: 42000 },
      { name: "Beras", qty: 10, unit: "kg", price: 14500 },
      { name: "Cabai merah", qty: 1, unit: "kg", price: 48000 },
      { name: "Santan kelapa", qty: 6, unit: "butir", price: 9000 },
      { name: "Daun singkong", qty: 5, unit: "ikat", price: 3000 },
    ];
    out.push({ id: uid(), type: "belanja_modal", at: pg.toISOString(), items: bel, total: sumItems(bel), source: "receipt", note: "Pasar Beringharjo", isDemo: true });
    if (day.getDate() % 3 === 0) {
      const ops = [{ name: "Gas LPG 12 kg", qty: 1, price: 210000 }];
      out.push({ id: uid(), type: "operasional", at: pg.toISOString(), items: ops, total: 210000, source: "manual", isDemo: true });
    }
  }
  return out.map((tx) => ({ ...tx, createdAt: tx.at }));
}

function load(): Transaction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw).map((tx: Transaction) => ({ ...tx, createdAt: tx.createdAt ?? tx.at }));
  } catch {}
  const seeded = seedHistory();
  save(seeded);
  return seeded;
}
function save(all: Transaction[]) {
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
}

const SAMPLE_SPEECH = [
  "nasi 2 rendang 1 perkedel 2 kuah gulai 1",
  "nasi tiga ayam pop dua daun singkong satu es teh tiga",
  "satu nasi satu dendeng balado satu es jeruk",
  "nasi 1 ayam gulai 1 telur balado 1 teh hangat 1",
  "makan karyawan nasi dua gulai ikan dua",
];
let speechIdx = 0;

const RECEIPTS: (Omit<ReceiptResult, "items"> & { items: LineItem[] })[] = [
  {
    merchant: "Toko Sembako Rejeki, Pasar Beringharjo",
    date: "",
    items: [
      { name: "Beras IR64", qty: 25, unit: "kg", price: 14200 },
      { name: "Minyak goreng", qty: 5, unit: "liter", price: 18000 },
      { name: "Gula pasir", qty: 2, unit: "kg", price: 17500 },
      { name: "Teh tubruk", qty: 4, unit: "bungkus", price: 6500 },
      { name: "Bawang merah", qty: 2, unit: "kg", price: 38000 },
      { name: "Bawang putih", qty: 1, unit: "kg", price: 36000 },
      { name: "Gas LPG 3 kg", qty: 2, unit: "tabung", price: 22000 },
      { name: "Plastik kresek", qty: 1, unit: "pak", price: 12000 },
      { name: "Sabun cuci piring", qty: 1, unit: "botol", price: 15000 },
    ],
    total: 0,
  },
  {
    merchant: "Kios Daging Pak Slamet",
    date: "",
    items: [
      { name: "Daging sapi has dalam", qty: 3, unit: "kg", price: 138000 },
      { name: "Kikil sapi", qty: 2, unit: "kg", price: 55000 },
      { name: "Ayam potong", qty: 5, unit: "ekor", price: 42000 },
      { name: "Telur ayam", qty: 3, unit: "kg", price: 29000 },
    ],
    total: 0,
  },
];
let receiptIdx = 0;

function bucketsFor(range: SummaryRange, all: Transaction[]): SummaryBucket[] {
  const now = new Date();
  const days = range === "daily" ? 7 : 14;
  const buckets: SummaryBucket[] = [];
  if (range === "daily") {
    for (let d = days - 1; d >= 0; d--) {
      const s = new Date(now); s.setDate(now.getDate() - d); s.setHours(0, 0, 0, 0);
      const e = new Date(s); e.setDate(s.getDate() + 1);
      buckets.push(fill(s.toLocaleDateString("id-ID", { weekday: "short" }), s, e, all));
    }
  } else {
    for (let w = 1; w >= 0; w--) {
      const e = new Date(now); e.setHours(24, 0, 0, 0); e.setDate(e.getDate() - w * 7);
      const s = new Date(e); s.setDate(e.getDate() - 7);
      buckets.push(fill(w === 0 ? "Minggu ini" : "Minggu lalu", s, e, all));
    }
  }
  return buckets;
}

function fill(label: string, s: Date, e: Date, all: Transaction[]): SummaryBucket {
  const b = { label, start: s.toISOString(), revenue: 0, belanjaModal: 0, operasional: 0, profit: 0 };
  for (const t of all) {
    if (!countsInSummary(t)) continue;
    const at = new Date(t.at);
    if (at < s || at >= e) continue;
    if (t.type === "sale") b.revenue += t.total;
    else if (t.type === "belanja_modal") b.belanjaModal += t.total;
    else b.operasional += t.total;
  }
  b.profit = b.revenue - b.belanjaModal - b.operasional;
  return b;
}

export const mockApi: PetungApi = {
  async getMenu(options) {
    await wait(80, 200);
    return options?.includeArchived ? getCatalog() : getActiveCatalog();
  },
  async saveMenu(items) {
    await wait(80, 150);
    saveCatalog(items);
    return items;
  },
  async listStores() {
    await wait(60, 120);
    return mockStores();
  },
  async createStore(input) {
    await wait(100, 200);
    const store = { ...checkStore(input), id: `w${Date.now().toString(36)}`, createdAt: new Date().toISOString() };
    saveMockStores([...mockStores(), store]);
    return store;
  },
  async updateStore(id, input) {
    await wait(100, 200);
    const all = mockStores();
    const cur = all.find((s) => s.id === id);
    if (!cur) throw new Error("warung tidak ditemukan");
    const next = { ...cur, ...checkStore(input) };
    if (id === DEFAULT_STORE_ID) saveStoreProfile({ ...getStoreProfile(), name: next.name, openingTime: next.openingTime, closingTime: next.closingTime });
    saveMockStores(all.map((s) => (s.id === id ? next : s)));
    return next;
  },
  async getProfile() {
    const p = getStoreProfile();
    return p.onboardingComplete ? { ...p, whatsappNumber: p.whatsappNumber ?? "", updatedAt: p.completedAt ?? "" } : null;
  },
  async saveProfile(profile) {
    saveStoreProfile({ ...getStoreProfile(), ...profile });
    return { ...profile, updatedAt: new Date().toISOString() };
  },
  async transcribe() {
    await wait(600, 1100);
    const text = SAMPLE_SPEECH[speechIdx++ % SAMPLE_SPEECH.length];
    return { text, language: "id-ID" };
  },
  async parseOrder(text) {
    await wait(250, 500);
    return parseOrderText(text, getActiveCatalog());
  },
  async summarizeOwnerBatch(input) {
    if (!AI_BASE) throw new Error("AI lokal belum dikonfigurasi. Isi NEXT_PUBLIC_AI_API_URL.");
    const response = await fetch(`${AI_BASE}/v1/owner/batches/summarize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error || `AI lokal gagal (${response.status})`);
    }
    return validateOwnerBatchResult(await response.json(), input.batchId, input.catalog);
  },
  async parseReceipt() {
    await wait(1400, 2200);
    const base = RECEIPTS[receiptIdx++ % RECEIPTS.length];
    const items = base.items.map((x) => ({ ...x, category: guessReceiptCategory(x.name) }));
    return { ...base, items, date: new Date().toISOString().slice(0, 10), total: sumItems(items) };
  },
  async listTransactions(p = {}) {
    await wait(100, 250);
    // only the default warung has recorded data until transactions carry store_id
    if (p.storeId && p.storeId !== DEFAULT_STORE_ID) return [];
    return load()
      .filter((t) => (!p.type || t.type === p.type) && (!p.types || p.types.includes(t.type)) && (!p.from || Date.parse(t.at) >= Date.parse(p.from)) && (!p.to || Date.parse(t.at) < Date.parse(p.to)))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, p.limit);
  },
  async saveVoiceBatch({ batchId, entries, ...shared }) {
    const all = load();
    const keys = new Set(voiceBatchKeys(batchId));
    const existing = all.filter(tx => tx.batchId && keys.has(tx.batchId));
    if (existing.length) return { transactions: existing, replayed: true };
    const transactions = entries.map((entry, index): Transaction => ({
      ...shared, ...entry, source: "voice", batchId: voiceEntryKey(batchId, index),
      id: uid(), createdAt: new Date().toISOString(), total: sumItems(entry.items),
    }));
    localStorage.setItem(KEY, JSON.stringify([...all, ...transactions]));
    return { transactions, replayed: false };
  },
  async createTransaction(tx: NewTransaction) {
    await wait(150, 300);
    const all = load();
    if (tx.batchId) {
      const existing = all.find((item) => item.batchId === tx.batchId);
      if (existing) return existing;
    }
    const t: Transaction = { ...tx, id: uid(), createdAt: new Date().toISOString(), total: tx.total ?? sumItems(tx.items) };
    all.push(t);
    save(all);
    return t;
  },
  async updateTransaction(id, patch) {
    await wait(120, 250);
    const all = load();
    const i = all.findIndex((t) => t.id === id);
    if (i < 0) throw new Error("Transaksi tidak ditemukan");
    const next = { ...all[i], ...patch } as Transaction;
    next.total = patch.total ?? sumItems(next.items);
    all[i] = next;
    save(all);
    return next;
  },
  async deleteTransaction(id) {
    await wait(100, 200);
    save(load().filter((t) => t.id !== id));
  },
  async getSummary(range) {
    await wait(200, 400);
    const profile = getStoreProfile();
    const all = load().filter((tx) => !(profile.onboardingComplete && tx.isDemo));
    const buckets = bucketsFor(range, all);
    const totals = buckets.reduce(
      (a, b) => ({
        revenue: a.revenue + b.revenue, belanjaModal: a.belanjaModal + b.belanjaModal,
        operasional: a.operasional + b.operasional, profit: a.profit + b.profit,
        saleCount: a.saleCount, staffMeals: a.staffMeals,
        paymentBreakdown: a.paymentBreakdown,
      }),
      { revenue: 0, belanjaModal: 0, operasional: 0, profit: 0, saleCount: 0, staffMeals: 0, paymentBreakdown: { tunai: 0, qris: 0, other: 0 } },
    );
    const from = buckets[0].start;
    for (const t of all) {
      if (t.at < from) continue;
      if (!countsInSummary(t)) continue;
      if (t.type === "sale") {
        totals.saleCount++;
        if (t.paymentMethod === "tunai") totals.paymentBreakdown.tunai += t.total;
        else if (t.paymentMethod === "qris") totals.paymentBreakdown.qris += t.total;
        else totals.paymentBreakdown.other += t.total;
      }
      if (t.type === "staff_meal") totals.staffMeals += t.total;
    }
    return { range, buckets, totals } satisfies Summary;
  },
};
