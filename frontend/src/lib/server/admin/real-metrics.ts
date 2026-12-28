import "server-only";
import type { Client } from "@libsql/client";
import { growthDatabase } from "../growth/db";
import { adminDatabase } from "./db";
import { migrateAdminMetricsV1 } from "../migrations/admin-metrics-v1";
import { maskEmail } from "../growth/util";

export const DAY_MS = 86_400_000;
export const WIB_OFFSET_MS = 7 * 3600_000;
export const MIN_PRODUCT_STORES = 3;
export const PRODUCT_PERIODS = [7, 30, 90] as const;
export const PRODUCT_CATEGORIES = ["nasi", "lauk", "sayur", "minuman", "tambahan", "lainnya"] as const;

const iso = (ms: number) => new Date(ms).toISOString();
const num = (value: unknown) => Number(value ?? 0) || 0;
const parseMs = (value: unknown): number => {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : NaN;
};
const VAILD_TX = "COALESCE(t.review_status,'') NOT IN ('pending','discarded') AND COALESCE(t.is_demo,0)=0";

let ready: Promise<void> | undefined;
async function db(): Promise<Client> {
  const client = await growthDatabase();
  ready ??= migrateAdminMetricsV1(client).catch((error) => { ready = undefined; throw error; });
  await ready;
  return client;
}

export function wibDayStartMs(ms: number): number {
  return Math.floor((ms + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
}
/** WIB calendar week starts on Monday 00:00 WIB. */
export function wibWeekStartMs(ms: number): number {
  const dayStart = wibDayStartMs(ms);
  const dow = new Date(dayStart + WIB_OFFSET_MS).getUTCDay();
  return dayStart - ((dow + 6) % 7) * DAY_MS;
}
/** YYYY-MM-DD in WIB for a timestamp or ISO string. */
export function wibDayKey(value: number | string): string {
  const ms = typeof value === "number" ? value : parseMs(value);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + WIB_OFFSET_MS).toISOString().slice(0, 10);
}
export function wibMonthKey(ms: number): string {
  return wibDayKey(ms).slice(0, 7);
}

function dayWindow(now: number, days: number) {
  const today = wibDayStartMs(now);
  const start = today - (days - 1) * DAY_MS;
  return { today, start, end: today + DAY_MS, prevStart: start - days * DAY_MS };
}

async function excludedStores(client: Client) {
  const res = await client.execute("SELECT id, user_id FROM stores WHERE is_demo=1");
  const storeIds = new Set(res.rows.map((row) => String(row.id)));
  const userIds = new Set(res.rows.map((row) => String(row.user_id)).filter(Boolean));
  return { storeIds, userIds, count: res.rows.length };
}

/* ---------- Akuisisi (registrations per WIB day and source) ---------- */
export type AcquisitionReal = Awaited<ReturnType<typeof acquisitionReal>>;
export async function acquisitionReal(now = Date.now(), days = 30) {
  const client = await db();
  const excluded = await excludedStores(client);
  const { start, end } = dayWindow(now, days);
  const [usersRes, refRes, vouchRes] = await Promise.all([
    client.execute("SELECT id, created_at FROM users"),
    client.execute("SELECT referred_user_id FROM referrals"),
    client.execute("SELECT user_id FROM voucher_redemptions"),
  ]);
  const referralUsers = new Set(refRes.rows.map((row) => String(row.referred_user_id)));
  const voucherUsers = new Set(vouchRes.rows.map((row) => String(row.user_id)));
  const dailyMap = new Map<string, { day: string; total: number; referral: number; voucher: number; direct: number }>();
  const totals = { referral: 0, voucher: 0, direct: 0, total: 0 };
  for (const row of usersRes.rows) {
    const userId = String(row.id);
    if (excluded.userIds.has(userId)) continue;
    const ms = parseMs(row.created_at);
    if (!Number.isFinite(ms) || ms < start || ms >= end) continue;
    const day = wibDayKey(ms);
    const source = referralUsers.has(userId) ? "referral" : voucherUsers.has(userId) ? "voucher" : "direct";
    const bucket = dailyMap.get(day) ?? { day, total: 0, referral: 0, voucher: 0, direct: 0 };
    bucket.total += 1;
    bucket[source] += 1;
    totals[source] += 1;
    totals.total += 1;
    dailyMap.set(day, bucket);
  }
  return {
    days,
    total: totals.total,
    sources: [
      { key: "referral", label: "Ajakan", count: totals.referral },
      { key: "voucher", label: "Voucher", count: totals.voucher },
      { key: "direct", label: "Langsung", count: totals.direct },
    ],
    daily: [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
    demoStores: excluded.count,
    updatedAt: iso(now),
  };
}

/* ---------- Funnel (daftar -> toko siap -> transaksi pertama -> aktif 7 hari) ---------- */
type FunnelState = { createdMs: number; ready: boolean; firstTxMs: number | null; active7: boolean };

async function funnelCohort(client: Client, excluded: Awaited<ReturnType<typeof excludedStores>>, now: number) {
  const activeStart = wibDayStartMs(now) - 6 * DAY_MS;
  const activeEnd = wibDayStartMs(now) + DAY_MS;
  const [usersRes, storesRes, profilesRes, txRes] = await Promise.all([
    client.execute("SELECT id, created_at FROM users"),
    client.execute("SELECT id, user_id FROM stores WHERE is_demo=0"),
    client.execute("SELECT store_id, value FROM store_profiles"),
    client.execute({ sql: `SELECT t.store_id, t.at_utc FROM transactions t JOIN stores s ON s.id=t.store_id WHERE s.is_demo=0 AND ${VAILD_TX}`, args: [] }),
  ]);
  const readyStores = new Set<string>();
  for (const row of profilesRes.rows) {
    try {
      const profile = JSON.parse(String(row.value ?? "{}")) as { onboardingComplete?: boolean };
      if (profile.onboardingComplete === true) readyStores.add(String(row.store_id));
    } catch {}
  }
  const storeByUser = new Map<string, { id: string; ready: boolean }>();
  for (const row of storesRes.rows) {
    const storeId = String(row.id);
    const userId = String(row.user_id);
    if (!storeByUser.has(userId)) storeByUser.set(userId, { id: storeId, ready: readyStores.has(storeId) });
  }
  const txByStore = new Map<string, number[]>();
  for (const row of txRes.rows) {
    const at = parseMs(row.at_utc);
    if (!Number.isFinite(at)) continue;
    const storeId = String(row.store_id);
    const list = txByStore.get(storeId) ?? [];
    list.push(at);
    txByStore.set(storeId, list);
  }
  const states = new Map<string, FunnelState>();
  for (const row of usersRes.rows) {
    const userId = String(row.id);
    if (excluded.userIds.has(userId)) continue;
    const createdMs = parseMs(row.created_at);
    if (!Number.isFinite(createdMs)) continue;
    const store = storeByUser.get(userId);
    const times = store ? txByStore.get(store.id) ?? [] : [];
    states.set(userId, {
      createdMs,
      ready: Boolean(store?.ready),
      firstTxMs: times.length ? Math.min(...times) : null,
      active7: times.some((at) => at >= activeStart && at < activeEnd),
    });
  }
  return states;
}

export async function funnelReal(now = Date.now(), days = 30) {
  const client = await db();
  const excluded = await excludedStores(client);
  const { start, end } = dayWindow(now, days);
  const states = await funnelCohort(client, excluded, now);
  let daftar = 0, tokoSiap = 0, transaksiPertama = 0, aktif7 = 0;
  const durations: number[] = [];
  const byMonthMap = new Map<string, { month: string; daftar: number; tokoSiap: number; transaksiPertama: number }>();
  for (const state of states.values()) {
    const inPeriod = state.createdMs >= start && state.createdMs < end;
    if (inPeriod) {
      daftar++;
      if (state.ready) tokoSiap++;
      if (state.firstTxMs !== null) {
        transaksiPertama++;
        durations.push(Math.max(0, (state.firstTxMs - state.createdMs) / DAY_MS));
      }
      if (state.active7) aktif7++;
    }
    if (!inPeriod) continue;
    const month = wibMonthKey(state.createdMs);
    const bucket = byMonthMap.get(month) ?? { month, daftar: 0, tokoSiap: 0, transaksiPertama: 0 };
    bucket.daftar++;
    if (state.ready) bucket.tokoSiap++;
    if (state.firstTxMs !== null) bucket.transaksiPertama++;
    byMonthMap.set(month, bucket);
  }
  durations.sort((a, b) => a - b);
  const median = durations.length
    ? durations.length % 2 ? durations[Math.floor(durations.length / 2)] : (durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2
    : null;
  return {
    days,
    steps: [
      { key: "daftar", label: "Daftar", value: daftar },
      { key: "toko_siap", label: "Toko siap (profil tersimpan)", value: tokoSiap },
      { key: "transaksi_pertama", label: "Transaksi pertama", value: transaksiPertama },
      { key: "aktif_7_hari", label: "Aktif 7 hari terakhir", value: aktif7 },
    ],
    byMonth: [...byMonthMap.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 6),
    medianDaysToFirstTx: median,
    demoStores: excluded.count,
    updatedAt: iso(now),
  };
}

/* ---------- Pemakaian fitur (dari transactions.source) ---------- */
export async function featureUsageReal(now = Date.now(), days = 30) {
  const client = await db();
  const excluded = await excludedStores(client);
  const { start, end, prevStart } = dayWindow(now, days);
  const res = await client.execute({
    sql: `SELECT t.store_id, t.source, t.at_utc FROM transactions t JOIN stores s ON s.id=t.store_id
          WHERE s.is_demo=0 AND ${VAILD_TX} AND t.at_utc >= ? AND t.at_utc < ?`,
    args: [iso(prevStart), iso(end)],
  });
  const defs = [
    { key: "voice", label: "Suara (Kasir / Catat)", sources: new Set(["voice"]) },
    { key: "typed", label: "Ketik / manual", sources: new Set(["kasir", "manual"]) },
    { key: "receipt", label: "Foto struk", sources: new Set(["receipt"]) },
  ];
  const acc = defs.map((def) => ({ ...def, uses: 0, prevUses: 0, stores: new Set<string>() }));
  const activeStores = new Set<string>();
  let totalUses = 0;
  for (const row of res.rows) {
    const ms = parseMs(row.at_utc);
    if (!Number.isFinite(ms)) continue;
    const storeId = String(row.store_id);
    const source = String(row.source ?? "");
    const inCurrent = ms >= start && ms < end;
    if (inCurrent) activeStores.add(storeId);
    for (const item of acc) {
      if (!item.sources.has(source)) continue;
      if (inCurrent) {
        item.uses += 1;
        item.stores.add(storeId);
        totalUses += 1;
      } else if (ms >= prevStart && ms < start) item.prevUses += 1;
    }
  }
  const active = activeStores.size;
  return {
    days,
    totalUses,
    activeStores: active,
    features: acc.map((item) => ({
      key: item.key, label: item.label, uses: item.uses, prevUses: item.prevUses,
      stores: item.stores.size, reach: active ? item.stores.size / active : 0,
      trend: item.prevUses ? (item.uses - item.prevUses) / item.prevUses : null,
    })),
    demoStores: excluded.count,
    updatedAt: iso(now),
  };
}

/* ---------- Retensi kohort per minggu WIB (Senin) ---------- */
export async function retentionReal(now = Date.now(), weeks = 8) {
  const client = await db();
  const excluded = await excludedStores(client);
  const currentWeekStart = wibWeekStartMs(now);
  const earliest = currentWeekStart - (weeks - 1) * 7 * DAY_MS;
  const [usersRes, txRes, storesRes] = await Promise.all([
    client.execute("SELECT id, created_at FROM users"),
    client.execute({ sql: `SELECT t.store_id, t.at_utc FROM transactions t JOIN stores s ON s.id=t.store_id WHERE s.is_demo=0 AND ${VAILD_TX}`, args: [] }),
    client.execute("SELECT id, user_id FROM stores WHERE is_demo=0"),
  ]);
  const userByStore = new Map<string, string>();
  for (const row of storesRes.rows) userByStore.set(String(row.id), String(row.user_id));
  const cohorts = new Map<number, { members: Set<string>; active: Map<number, Set<string>> }>();
  for (const row of usersRes.rows) {
    const userId = String(row.id);
    if (excluded.userIds.has(userId)) continue;
    const createdMs = parseMs(row.created_at);
    if (!Number.isFinite(createdMs)) continue;
    const weekStart = wibWeekStartMs(createdMs);
    if (weekStart < earliest || weekStart > currentWeekStart) continue;
    const cohort = cohorts.get(weekStart) ?? { members: new Set<string>(), active: new Map<number, Set<string>>() };
    cohort.members.add(userId);
    cohorts.set(weekStart, cohort);
  }
  for (const row of txRes.rows) {
    const storeId = String(row.store_id);
    const userId = userByStore.get(storeId);
    if (!userId) continue;
    const atMs = parseMs(row.at_utc);
    if (!Number.isFinite(atMs)) continue;
    for (const [weekStart, cohort] of cohorts) {
      if (!cohort.members.has(userId)) continue;
      const txWeekStart = wibWeekStartMs(atMs);
      const offset = Math.round((txWeekStart - weekStart) / (7 * DAY_MS));
      if (offset < 0 || offset >= weeks) continue;
      const set = cohort.active.get(offset) ?? new Set<string>();
      set.add(userId);
      cohort.active.set(offset, set);
    }
  }
  const result = [...cohorts.entries()].sort(([a], [b]) => a - b).map(([weekStart, cohort]) => {
    const maxWeek = Math.min(weeks - 1, Math.floor((currentWeekStart - weekStart) / (7 * DAY_MS)));
    const size = cohort.members.size;
    const cells = Array.from({ length: weeks }, (_, k) => {
      if (k > maxWeek || size === 0) return null;
      return (cohort.active.get(k)?.size ?? 0) / size;
    });
    return { weekStart: wibDayKey(weekStart), size, cells };
  });
  return { weeks, cohorts: result, demoStores: excluded.count, updatedAt: iso(now) };
}

/* ---------- Produk terlaris (agregat, minimal 3 toko) ---------- */
export type ProductFilterReal = { days?: number; category?: string };
export function normalizeProductFilterReal(sp: { days?: string; category?: string }): Required<ProductFilterReal> {
  const days = (PRODUCT_PERIODS as readonly number[]).includes(Number(sp.days)) ? Number(sp.days) : 30;
  const category = (PRODUCT_CATEGORIES as readonly string[]).includes(sp.category ?? "") ? sp.category! : "";
  return { days, category };
}
function productKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 100);
}

export async function topProductsReal(filter: ProductFilterReal = {}, now = Date.now()) {
  const norm = normalizeProductFilterReal({ days: String(filter.days ?? 30), category: filter.category ?? "" });
  const { days, category } = norm;
  const client = await db();
  const excluded = await excludedStores(client);
  const { start, end, prevStart } = dayWindow(now, days);
  const [txRes, menuRes] = await Promise.all([
    client.execute({
      sql: `SELECT t.store_id, t.at_utc, t.items FROM transactions t JOIN stores s ON s.id=t.store_id
            WHERE t.type='sale' AND s.is_demo=0 AND ${VAILD_TX} AND t.at_utc >= ? AND t.at_utc < ?`,
      args: [iso(prevStart), iso(end)],
    }),
    client.execute("SELECT store_id, id, category FROM store_menu_items"),
  ]);
  const categoryByMenu = new Map<string, string>();
  for (const row of menuRes.rows) categoryByMenu.set(`${String(row.store_id)}|${String(row.id)}`, String(row.category));
  type Agg = { names: Map<string, number>; categories: Map<string, number>; units: number; revenue: number; stores: Set<string>; spark: number[] };
  const current = new Map<string, Agg>();
  const previous = new Map<string, number>();
  const buckets = 8;
  for (const row of txRes.rows) {
    const storeId = String(row.store_id);
    const atMs = parseMs(row.at_utc);
    if (!Number.isFinite(atMs)) continue;
    const inCurrent = atMs >= start && atMs < end;
    if (!inCurrent && (atMs < prevStart || atMs >= start)) continue;
    let items: unknown;
    try { items = JSON.parse(String(row.items ?? "[]")); } catch { continue; }
    if (!Array.isArray(items)) continue;
    const dayIndex = Math.max(0, Math.min(days - 1, Math.floor((wibDayStartMs(atMs) - start) / DAY_MS)));
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const name = typeof item.name === "string" ? item.name.trim().slice(0, 100) : "";
      const qty = Number(item.qty), price = Number(item.price);
      if (!name || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) continue;
      const key = productKey(name);
      if (!key) continue;
      const itemCategory = categoryByMenu.get(`${storeId}|${typeof item.menuId === "string" ? item.menuId : ""}`) ?? "lainnya";
      if (category && itemCategory !== category) continue;
      if (!inCurrent) {
        previous.set(key, (previous.get(key) ?? 0) + qty);
        continue;
      }
      const agg = current.get(key) ?? { names: new Map(), categories: new Map(), units: 0, revenue: 0, stores: new Set(), spark: Array(buckets).fill(0) };
      agg.names.set(name, (agg.names.get(name) ?? 0) + 1);
      agg.categories.set(itemCategory, (agg.categories.get(itemCategory) ?? 0) + 1);
      agg.units += qty;
      agg.revenue += Math.round(qty * price);
      agg.stores.add(storeId);
      const b = Math.min(buckets - 1, Math.floor((dayIndex * buckets) / days));
      agg.spark[b] += qty;
      current.set(key, agg);
    }
  }
  const mostCommon = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const eligible = [...current.entries()].filter(([, agg]) => agg.stores.size >= MIN_PRODUCT_STORES).sort((a, b) => b[1].units - a[1].units || b[1].revenue - a[1].revenue);
  const totalsStores = new Set<string>();
  let totalUnits = 0, totalRevenue = 0;
  for (const [, agg] of eligible) {
    totalUnits += agg.units;
    totalRevenue += agg.revenue;
    for (const store of agg.stores) totalsStores.add(store);
  }
  const products = eligible.slice(0, 20).map(([key, agg], index) => {
    const before = previous.get(key) ?? 0;
    return {
      rank: index + 1,
      key,
      name: mostCommon(agg.names),
      category: mostCommon(agg.categories) || "lainnya",
      units: agg.units,
      revenue: agg.revenue,
      stores: agg.stores.size,
      prevUnits: before,
      trend: before ? (agg.units - before) / before : null,
      spark: agg.spark,
    };
  });
  return {
    days, category, minProductStores: MIN_PRODUCT_STORES,
    products,
    totals: { units: totalUnits, revenue: totalRevenue, stores: totalsStores.size },
    demoStores: excluded.count,
    updatedAt: iso(now),
  };
}

/* ---------- Feedback dari laporan Bantuan ---------- */
export async function feedbackSummaryReal(now = Date.now(), withIdentity = true) {
  const client = await db();
  const excluded = await excludedStores(client);
  const res = await client.execute(`
    SELECT t.id, t.subject, t.status, t.created_at, t.updated_at, t.store_id,
      s.name AS store_name, p.value AS profile_value, u.email, u.name AS user_name,
      (SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT sender FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
      (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id) AS message_count
    FROM support_tickets t
    LEFT JOIN stores s ON s.id = t.store_id
    LEFT JOIN store_profiles p ON p.store_id = t.store_id
    LEFT JOIN users u ON u.id = t.user_id
    WHERE COALESCE(s.is_demo,0)=0
    ORDER BY t.updated_at DESC
  `);
  const counts = { new: 0, in_progress: 0, done: 0, total: res.rows.length };
  for (const row of res.rows) {
    const status = String(row.status);
    if (status === "new" || status === "in_progress" || status === "done") counts[status] += 1;
  }
  const items = withIdentity ? res.rows.map((row) => {
    let profile: { name?: string } = {};
    try { profile = row.profile_value ? JSON.parse(String(row.profile_value)) : {}; } catch {}
    const storeName = profile.name || String(row.store_name || "Warung tanpa nama");
    return {
      id: String(row.id), subject: String(row.subject || ""), status: String(row.status),
      storeName, emailMasked: maskEmail(String(row.email ?? "")),
      createdAt: String(row.created_at ?? ""), updatedAt: String(row.updated_at ?? ""),
      lastMessage: String(row.last_message ?? ""), lastSender: String(row.last_sender ?? ""), messageCount: num(row.message_count),
    };
  }) : [];
  return { counts, items, demoStores: excluded.count, updatedAt: iso(now) };
}

/* ---------- Ringkasan (tanpa toko demo) ---------- */
export async function overviewReal(now = Date.now()) {
  const client = await db();
  const excluded = await excludedStores(client);
  const nowIso = iso(now);
  const { start: userStart, end: userEnd } = dayWindow(now, 30);
  const active7Start = wibDayStartMs(now) - 6 * DAY_MS;
  const active7End = wibDayStartMs(now) + DAY_MS;
  const count = async (sql: string, args: (string | number)[] = []) => num((await client.execute({ sql, args })).rows[0]?.n);
  const [users, stores, activeAccess, exempt, redemptions, pendingRef, rewardedRef, newTickets, openTickets, newUsers30d, activeStores7d] = await Promise.all([
    count("SELECT count(*) n FROM users WHERE id NOT IN (SELECT user_id FROM stores WHERE is_demo=1)"),
    count("SELECT count(*) n FROM stores WHERE user_id <> '' AND is_demo=0"),
    count("SELECT count(*) n FROM store_access sa JOIN stores s ON s.id=sa.store_id WHERE s.is_demo=0 AND sa.expires_at > ? AND sa.revoked_at = ''", [nowIso]),
    count("SELECT count(*) n FROM access_exempt e WHERE e.user_id NOT IN (SELECT user_id FROM stores WHERE is_demo=1)"),
    count("SELECT count(*) n FROM voucher_redemptions r JOIN stores s ON s.id=r.store_id WHERE s.is_demo=0"),
    count("SELECT count(*) n FROM referrals r JOIN stores s ON s.id=r.referrer_store_id WHERE s.is_demo=0 AND r.status='pending'"),
    count("SELECT count(*) n FROM referrals r JOIN stores s ON s.id=r.referrer_store_id WHERE s.is_demo=0 AND r.status='rewarded'"),
    count("SELECT count(*) n FROM support_tickets t LEFT JOIN stores s ON s.id=t.store_id WHERE COALESCE(s.is_demo,0)=0 AND t.status='new'"),
    count("SELECT count(*) n FROM support_tickets t LEFT JOIN stores s ON s.id=t.store_id WHERE COALESCE(s.is_demo,0)=0 AND t.status IN ('new','in_progress')"),
    count("SELECT count(*) n FROM users WHERE id NOT IN (SELECT user_id FROM stores WHERE is_demo=1) AND created_at >= ? AND created_at < ?", [iso(userStart), iso(userEnd)]),
    count("SELECT count(DISTINCT t.store_id) n FROM transactions t JOIN stores s ON s.id=t.store_id WHERE s.is_demo=0 AND t.is_demo=0 AND COALESCE(t.review_status,'') NOT IN ('pending','discarded') AND t.at_utc >= ? AND t.at_utc < ?", [iso(active7Start), iso(active7End)]),
  ]);
  const recentRes = await client.execute(`
    SELECT t.id, t.subject, t.status, t.updated_at,
      (SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT sender FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) AS last_sender
    FROM support_tickets t
    LEFT JOIN stores s ON s.id=t.store_id
    WHERE COALESCE(s.is_demo,0)=0
    ORDER BY t.updated_at DESC, t.id DESC
    LIMIT 5
  `);
  const recentTickets = recentRes.rows.map((row) => ({
    id: String(row.id), subject: String(row.subject || ""), status: String(row.status),
    updatedAt: String(row.updated_at ?? ""), lastMessage: String(row.last_message ?? ""), lastSender: String(row.last_sender ?? ""),
  }));
  return { users, stores, activeAccess, exempt, redemptions, pendingRef, rewardedRef, newTickets, openTickets, newUsers30d, activeStores7d, recentTickets, demoStores: excluded.count, updatedAt: nowIso };
}


/* ---------- Log akses: label bahasa biasa + filter kunjungan halaman ---------- */
export function isVisitAction(action: string): boolean {
  return action.startsWith("view.");
}

const STATUS_WORD: Record<string, string> = { new: "Baru", in_progress: "Diproses", done: "Selesai" };

export function adminActionLabel(action: string, target = ""): string {
  if (action === "login") return "Masuk ke admin";
  if (action === "view.access_log") return "Membuka log akses";
  if (action === "view.referrals") return "Melihat data referral";
  if (action === "view.vouchers") return "Melihat daftar voucher";
  if (action === "view.vouchers_page") return "Membuka halaman voucher";
  if (action === "view.support") return "Melihat daftar laporan bantuan";
  if (action === "view.support_page") return "Membuka halaman bantuan";
  if (action === "view.payments") return "Melihat data pembayaran";
  if (action === "view.payments_page") return "Membuka menu pembayaran";
  if (action === "view.payment_proof") return "Melihat bukti bayar";
  if (action === "payment.config.update") return "Mengubah paket pembayaran";
  if (action === "payment.qris.update") return "Mengganti gambar QRIS";
  if (action === "payment.approve") return "Mengaktifkan pembayaran";
  if (action === "payment.reject") return "Menolak pembayaran";
  if (action === "view.users") return "Mencari daftar pengguna";
  if (action === "view.users_page") return "Membuka halaman pengguna";
  if (action === "view.user") return "Melihat detail pengguna";
  if (action === "view.user_detail") return "Membuka detail pengguna";
  if (action === "view.feedback_notes") return "Membuka halaman feedback";
  if (action === "view.product_stores") return "Melihat rincian produk per warung";
  if (action === "referral.settings") return "Mengubah setelan referral";
  if (action === "referral.cancel") return "Membatalkan referral";
  if (action === "support.reply") return "Membalas laporan bantuan";
  if (action === "voucher.create") return "Membuat voucher";
  if (action === "voucher.update") return "Mengubah voucher";
  if (action === "user.demo.set") return target.includes("demo=1") ? "Menandai toko sebagai demo" : "Melepas tanda demo toko";
  if (action === "user.access.extend") return "Memperpanjang akses akun";
  if (action === "user.access.revoke") return "Mencabut akses akun";
  if (action.startsWith("feedback.add.")) return "Menambah catatan feedback";
  if (action.startsWith("support.status.")) {
    const status = action.slice("support.status.".length);
    return `Mengubah status laporan ke ${STATUS_WORD[status] ?? "status lain"}`;
  }
  if (action.startsWith("view.")) return "Membuka halaman admin";
  return "Aktivitas admin";
}

export async function accessLogEntries(includeViews = false, limit = 300) {
  const db = await adminDatabase();
  const res = await db.execute({
    sql: `SELECT at, admin_username, action, target, ip FROM access_log
          ${includeViews ? "" : "WHERE action NOT LIKE 'view.%'"}
          ORDER BY id DESC LIMIT ?`,
    args: [limit],
  });
  return res.rows.map((r) => ({
    at: String(r.at), admin: String(r.admin_username), action: String(r.action), target: String(r.target), ip: String(r.ip),
  }));
}
