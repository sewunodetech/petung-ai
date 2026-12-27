import "server-only";
import type { Client } from "@libsql/client";
import { adminDatabase, FEATURES, MIN_GROUP_STORES, PRODUCT_CATEGORIES } from "./db";
import { CITIES } from "../../regions";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const n = (v: unknown) => Number(v ?? 0) || 0;
async function rows(db: Client, sql: string, args: (string | number)[] = []) {
  return (await db.execute({ sql, args })).rows as unknown as Record<string, unknown>[];
}
async function one(db: Client, sql: string, args: (string | number)[] = []) {
  return (await rows(db, sql, args))[0] ?? {};
}

export async function hasSeedData() {
  const db = await adminDatabase();
  return n((await one(db, "SELECT EXISTS(SELECT 1 FROM accounts WHERE seed=1) OR EXISTS(SELECT 1 FROM visits WHERE seed=1) AS s")).s) === 1;
}

/* ---------- overview (aggregate) ---------- */
/**
 * city filters everything that belongs to an account (signups, activity, revenue).
 * Landing visitors have no account, so visitors are null when a city is chosen.
 */
export async function overview(now = Date.now(), city = "") {
  const db = await adminDatabase();
  const d30 = iso(now - 30 * DAY), d60 = iso(now - 60 * DAY), d7 = iso(now - 7 * DAY), d1 = iso(now - DAY);
  const inCity = city ? " AND account_id IN (SELECT id FROM accounts WHERE city=?)" : "";
  const accCity = city ? " AND city=?" : "";
  const cArgs = city ? [city] : [];
  const pair = async (sql: string) => {
    const cur = n((await one(db, sql, [d30, iso(now), ...cArgs])).v);
    const prev = n((await one(db, sql, [d60, d30, ...cArgs])).v);
    return { cur, prev };
  };
  const visitors = city ? null : await pair("SELECT COUNT(DISTINCT day||visitor_hash) v FROM visits WHERE at>=? AND at<?");
  const signups = await pair(`SELECT COUNT(*) v FROM accounts WHERE signed_up_at>=? AND signed_up_at<?${accCity}`);
  const revenue = await pair(`SELECT COALESCE(SUM(amount),0) v FROM payments WHERE at>=? AND at<?${inCity}`);
  const active = async (since: string) => n((await one(db, `SELECT COUNT(DISTINCT account_id) v FROM events WHERE at>=? AND account_id<>''${inCity}`, [since, ...cArgs])).v);
  const totalAccounts = n((await one(db, `SELECT COUNT(*) v FROM accounts WHERE 1${accCity}`, cArgs)).v);
  const payingAccounts = n((await one(db, `SELECT COUNT(DISTINCT account_id) v FROM payments WHERE at>=?${inCity}`, [d30, ...cArgs])).v);
  const ec = city ? " AND e.account_id IN (SELECT id FROM accounts WHERE city=?)" : "";
  const daily = await rows(db, `
    WITH RECURSIVE d(day) AS (SELECT date(?) UNION ALL SELECT date(day,'+1 day') FROM d WHERE day < date(?))
    SELECT d.day,
      ${city ? "0" : "(SELECT COUNT(DISTINCT visitor_hash) FROM visits v WHERE v.day=d.day)"} visitors,
      (SELECT COUNT(*) FROM accounts a WHERE substr(a.signed_up_at,1,10)=d.day${city ? " AND a.city=?" : ""}) signups,
      (SELECT COUNT(DISTINCT account_id) FROM events e WHERE substr(e.at,1,10)=d.day AND e.account_id<>''${ec}) active
    FROM d`, [iso(now - 29 * DAY), iso(now), ...cArgs, ...cArgs]);
  return {
    visitors, signups, revenue, totalAccounts, payingAccounts,
    dau: await active(d1), wau: await active(d7), mau: await active(d30),
    daily: daily.map((r) => ({ day: String(r.day), visitors: n(r.visitors), signups: n(r.signups), active: n(r.active) })),
  };
}

/** Distinct account cities (for filters), most stores first. */
export async function cityOptions() {
  const db = await adminDatabase();
  return (await rows(db, "SELECT city, MAX(province) province, COUNT(*) c FROM accounts WHERE city<>'' GROUP BY city ORDER BY c DESC, city"))
    .map((r) => ({ city: String(r.city), province: String(r.province), stores: n(r.c) }));
}

/* ---------- funnel (aggregate) ---------- */
export async function funnel(days = 30, now = Date.now()) {
  const db = await adminDatabase();
  const since = iso(now - days * DAY);
  const visitors = n((await one(db, "SELECT COUNT(DISTINCT day||visitor_hash) v FROM visits WHERE at>=?", [since])).v);
  const c = await one(db, `SELECT COUNT(*) signups,
      SUM(activated_at<>'') activated,
      SUM(EXISTS(SELECT 1 FROM events e WHERE e.account_id=a.id AND e.at >= datetime(a.signed_up_at,'+7 days'))) retained,
      SUM(plan='pro') paid
    FROM accounts a WHERE signed_up_at>=?`, [since]);
  const steps = [
    { key: "visitors", label: "Pengunjung landing (unik/hari)", value: visitors },
    { key: "signups", label: "Daftar (onboarding selesai)", value: n(c.signups) },
    { key: "activated", label: "Aktif: transaksi pertama", value: n(c.activated) },
    { key: "retained", label: "Kembali setelah 7 hari", value: n(c.retained) },
    { key: "paid", label: "Berbayar (Pro)", value: n(c.paid) },
  ];
  const byMonth = await rows(db, `SELECT substr(signed_up_at,1,7) month, COUNT(*) signups, SUM(activated_at<>'') activated, SUM(plan='pro') paid
    FROM accounts GROUP BY month ORDER BY month DESC LIMIT 6`);
  const medianDays = await rows(db, `SELECT julianday(activated_at)-julianday(signed_up_at) d FROM accounts WHERE activated_at<>'' AND signed_up_at>=? ORDER BY d`, [since]);
  const median = medianDays.length ? n(medianDays[Math.floor(medianDays.length / 2)].d) : null;
  return { steps, byMonth: byMonth.map((r) => ({ month: String(r.month), signups: n(r.signups), activated: n(r.activated), paid: n(r.paid) })), medianDaysToActivate: median };
}

/* ---------- health flags ---------- */
export const FLAG_LABEL: Record<string, string> = {
  never_activated: "Belum pernah transaksi",
  inactive: "Tidak aktif ≥7 hari",
  churn_risk: "Risiko churn",
  usage_drop: "Pemakaian turun",
  errors: "Sering error",
};
export const FLAG_HELP: Record<string, string> = {
  never_activated: "Daftar ≥3 hari lalu dan belum ada transaksi pertama (kasir/catat/struk).",
  inactive: "Tidak ada event apa pun selama 7 hari atau lebih.",
  churn_risk: "Tidak aktif ≥14 hari, atau minimal dua tanda lain sekaligus.",
  usage_drop: "Event 7 hari terakhir < 50% dari 7 hari sebelumnya (minimal 10 event sebelumnya).",
  errors: "≥3 error (klien/API) dalam 7 hari terakhir.",
};

type AccountRow = { id: string; storeName: string; city: string; province: string; source: string; plan: string; signedUpAt: string; activatedAt: string; lastActiveAt: string; events7: number; eventsPrev7: number; errors7: number; flags: string[] };

async function accountRows(db: Client, now: number): Promise<AccountRow[]> {
  const d7 = iso(now - 7 * DAY), d14 = iso(now - 14 * DAY);
  const list = await rows(db, `SELECT a.*,
      (SELECT MAX(at) FROM events e WHERE e.account_id=a.id) last_event,
      (SELECT COUNT(*) FROM events e WHERE e.account_id=a.id AND e.at>=?) e7,
      (SELECT COUNT(*) FROM events e WHERE e.account_id=a.id AND e.at>=? AND e.at<?) ep7,
      (SELECT COUNT(*) FROM events e WHERE e.account_id=a.id AND e.at>=? AND e.name LIKE 'error.%') err7
    FROM accounts a`, [d7, d14, d7, d7]);
  return list.map((r) => {
    const last = String(r.last_event || r.last_active_at || r.signed_up_at);
    const idle = (now - Date.parse(last)) / DAY;
    const flags: string[] = [];
    if (!r.activated_at && now - Date.parse(String(r.signed_up_at)) > 3 * DAY) flags.push("never_activated");
    if (idle >= 7) flags.push("inactive");
    if (n(r.ep7) >= 10 && n(r.e7) < n(r.ep7) * 0.5) flags.push("usage_drop");
    if (n(r.err7) >= 3) flags.push("errors");
    if (idle >= 14 || flags.length >= 2) flags.push("churn_risk");
    return {
      id: String(r.id), storeName: String(r.store_name), city: String(r.city), province: String(r.province ?? ""), source: String(r.source), plan: String(r.plan),
      signedUpAt: String(r.signed_up_at), activatedAt: String(r.activated_at), lastActiveAt: last,
      events7: n(r.e7), eventsPrev7: n(r.ep7), errors7: n(r.err7), flags,
    };
  });
}

/** Aggregate only: number of accounts per health flag. Safe for every admin role. */
export async function healthCounts(now = Date.now(), city = "") {
  const list = (await accountRows(await adminDatabase(), now)).filter((a) => !city || a.city === city);
  const counts: Record<string, number> = Object.fromEntries(Object.keys(FLAG_LABEL).map((k) => [k, 0]));
  for (const a of list) for (const f of a.flags) counts[f]++;
  return { total: list.length, healthy: list.filter((a) => !a.flags.length).length, counts };
}

/** Per-user data. Call only after requireSuper() + audit(). */
export async function userList(filter: { flag?: string; plan?: string; q?: string; city?: string } = {}, now = Date.now()) {
  let list = await accountRows(await adminDatabase(), now);
  if (filter.city) list = list.filter((a) => a.city === filter.city);
  if (filter.flag) list = list.filter((a) => a.flags.includes(filter.flag!));
  if (filter.plan) list = list.filter((a) => a.plan === filter.plan);
  if (filter.q) list = list.filter((a) => a.storeName.toLowerCase().includes(filter.q!.toLowerCase()) || a.city.toLowerCase().includes(filter.q!.toLowerCase()));
  return list.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
}

/** Per-user data. Call only after requireSuper() + audit(). */
export async function userDetail(id: string, now = Date.now()) {
  const db = await adminDatabase();
  const account = (await accountRows(db, now)).find((a) => a.id === id);
  if (!account) return null;
  const features = await rows(db, "SELECT feature, COUNT(*) c, MAX(at) last FROM events WHERE account_id=? AND name='feature.use' GROUP BY feature ORDER BY c DESC", [id]);
  const recent = await rows(db, "SELECT at,name,feature,detail FROM events WHERE account_id=? ORDER BY at DESC LIMIT 25", [id]);
  const weekly = await rows(db, "SELECT strftime('%Y-%W',at) wk, COUNT(*) c FROM events WHERE account_id=? AND at>=? GROUP BY wk ORDER BY wk", [id, iso(now - 84 * DAY)]);
  const notes = await rows(db, "SELECT at,author,kind,score,body FROM feedback WHERE account_id=? ORDER BY at DESC LIMIT 20", [id]);
  const paid = n((await one(db, "SELECT COALESCE(SUM(amount),0) v FROM payments WHERE account_id=?", [id])).v);
  return {
    account, paid,
    features: features.map((r) => ({ feature: String(r.feature), count: n(r.c), last: String(r.last) })),
    recent: recent.map((r) => ({ at: String(r.at), name: String(r.name), feature: String(r.feature), detail: String(r.detail) })),
    weekly: weekly.map((r) => ({ week: String(r.wk), count: n(r.c) })),
    notes: notes.map((r) => ({ at: String(r.at), author: String(r.author), kind: String(r.kind), score: r.score == null ? null : n(r.score), body: String(r.body) })),
  };
}

/* ---------- feature usage (aggregate) ---------- */
export async function featureUsage(days = 30, now = Date.now()) {
  const db = await adminDatabase();
  const since = iso(now - days * DAY);
  const activeAccounts = n((await one(db, "SELECT COUNT(DISTINCT account_id) v FROM events WHERE at>=? AND account_id<>''", [since])).v);
  const list = await rows(db, "SELECT feature, COUNT(*) uses, COUNT(DISTINCT account_id) accounts FROM events WHERE name='feature.use' AND at>=? GROUP BY feature", [since]);
  const prev = await rows(db, "SELECT feature, COUNT(*) uses FROM events WHERE name='feature.use' AND at>=? AND at<? GROUP BY feature", [iso(now - 2 * days * DAY), since]);
  const prevMap = new Map(prev.map((r) => [String(r.feature), n(r.uses)]));
  const byName = new Map(list.map((r) => [String(r.feature), r]));
  return {
    activeAccounts,
    features: FEATURES.map((f) => {
      const r = byName.get(f);
      const accounts = n(r?.accounts);
      return { feature: f, uses: n(r?.uses), prevUses: prevMap.get(f) ?? 0, accounts, reach: activeAccounts ? accounts / activeAccounts : 0 };
    }).sort((a, b) => b.uses - a.uses),
  };
}

/* ---------- retention cohorts (aggregate, weekly) ---------- */
export async function retention(weeks = 8, now = Date.now()) {
  const db = await adminDatabase();
  const start = now - weeks * 7 * DAY;
  const accounts = await rows(db, "SELECT id, signed_up_at FROM accounts WHERE signed_up_at>=?", [iso(start)]);
  const events = await rows(db, "SELECT DISTINCT account_id, CAST((julianday(e.at)-julianday(a.signed_up_at))/7 AS INTEGER) wk FROM events e JOIN accounts a ON a.id=e.account_id WHERE a.signed_up_at>=? AND e.at>=a.signed_up_at", [iso(start)]);
  const activeWeeks = new Map<string, Set<number>>();
  for (const e of events) {
    const id = String(e.account_id);
    if (!activeWeeks.has(id)) activeWeeks.set(id, new Set());
    activeWeeks.get(id)!.add(n(e.wk));
  }
  const cohorts: { label: string; size: number; cells: (number | null)[] }[] = [];
  for (let w = 0; w < weeks; w++) {
    const from = start + w * 7 * DAY, to = from + 7 * DAY;
    const members = accounts.filter((a) => { const t = Date.parse(String(a.signed_up_at)); return t >= from && t < to; });
    const maxWeek = Math.floor((now - from) / (7 * DAY));
    const cells: (number | null)[] = [];
    for (let k = 0; k < weeks; k++) {
      if (k > maxWeek || !members.length) { cells.push(null); continue; }
      cells.push(members.filter((m) => activeWeeks.get(String(m.id))?.has(k)).length / members.length);
    }
    cohorts.push({ label: new Date(from).toISOString().slice(0, 10), size: members.length, cells });
  }
  return { weeks, cohorts };
}

/* ---------- acquisition (aggregate) ---------- */
export async function acquisition(days = 30, now = Date.now()) {
  const db = await adminDatabase();
  const since = iso(now - days * DAY);
  const bySource = await rows(db, `SELECT source, COUNT(*) signups, SUM(activated_at<>'') activated, SUM(plan='pro') paid FROM accounts WHERE signed_up_at>=? GROUP BY source ORDER BY signups DESC`, [since]);
  const group = (col: string) => rows(db, `SELECT CASE WHEN ${col}='' THEN '(langsung)' ELSE ${col} END k, COUNT(*) visits, COUNT(DISTINCT day||visitor_hash) visitors FROM visits WHERE at>=? GROUP BY k ORDER BY visitors DESC LIMIT 12`, [since]);
  const map = (list: Record<string, unknown>[]) => list.map((r) => ({ key: String(r.k), visits: n(r.visits), visitors: n(r.visitors) }));
  return {
    bySource: bySource.map((r) => ({ source: String(r.source), signups: n(r.signups), activated: n(r.activated), paid: n(r.paid) })),
    utm: map(await group("utm_source")), campaign: map(await group("utm_campaign")), referrer: map(await group("referrer_host")), path: map(await group("path")), device: map(await group("device")),
  };
}

/* ---------- errors & uptime (aggregate) ---------- */
export async function errorsUptime(now = Date.now()) {
  const db = await adminDatabase();
  const up = async (days: number) => {
    const r = await one(db, "SELECT COUNT(*) total, SUM(ok) ok, AVG(latency_ms) lat FROM uptime_pings WHERE at>=?", [iso(now - days * DAY)]);
    return { total: n(r.total), pct: n(r.total) ? n(r.ok) / n(r.total) : null, latency: Math.round(n(r.lat)) };
  };
  const daily = await rows(db, `
    WITH RECURSIVE d(day) AS (SELECT date(?) UNION ALL SELECT date(day,'+1 day') FROM d WHERE day < date(?))
    SELECT d.day, (SELECT COUNT(*) FROM events e WHERE substr(e.at,1,10)=d.day AND e.name='error.client') client,
      (SELECT COUNT(*) FROM events e WHERE substr(e.at,1,10)=d.day AND e.name='error.api') api FROM d`, [iso(now - 13 * DAY), iso(now)]);
  const top = await rows(db, "SELECT name, detail, COUNT(*) c, COUNT(DISTINCT account_id) accounts, MAX(at) last FROM events WHERE name LIKE 'error.%' AND at>=? GROUP BY name, detail ORDER BY c DESC LIMIT 15", [iso(now - 7 * DAY)]);
  const pings = await rows(db, "SELECT at, ok FROM uptime_pings WHERE at>=? ORDER BY at", [iso(now - 30 * DAY)]);
  const incidents: { start: string; end: string; minutes: number }[] = [];
  let open: string | null = null, last = "";
  for (const p of pings) {
    if (!n(p.ok) && !open) open = String(p.at);
    if (n(p.ok) && open) { incidents.push({ start: open, end: String(p.at), minutes: Math.round((Date.parse(String(p.at)) - Date.parse(open)) / 60000) }); open = null; }
    last = String(p.at);
  }
  if (open) incidents.push({ start: open, end: last, minutes: Math.round((Date.parse(last) - Date.parse(open)) / 60000) });
  return {
    uptime: { d1: await up(1), d7: await up(7), d30: await up(30) },
    daily: daily.map((r) => ({ day: String(r.day), client: n(r.client), api: n(r.api) })),
    top: top.map((r) => ({ name: String(r.name), detail: String(r.detail), count: n(r.c), accounts: n(r.accounts), last: String(r.last) })),
    incidents: incidents.reverse().slice(0, 10),
  };
}

/* ---------- feedback ---------- */
export async function npsByMonth() {
  const db = await adminDatabase();
  const list = await rows(db, `SELECT substr(at,1,7) month, COUNT(*) total, SUM(score>=9) promoters, SUM(score<=6) detractors FROM feedback WHERE kind='nps' GROUP BY month ORDER BY month DESC LIMIT 6`);
  return list.map((r) => ({ month: String(r.month), total: n(r.total), promoters: n(r.promoters), detractors: n(r.detractors), nps: n(r.total) ? Math.round(((n(r.promoters) - n(r.detractors)) / n(r.total)) * 100) : 0 }));
}

/** Notes feed. withIdentity=true only for super admins (and audited by the caller). */
export async function feedbackNotes(withIdentity: boolean, limit = 40) {
  const db = await adminDatabase();
  const list = await rows(db, `SELECT f.id, f.at, f.author, f.kind, f.score, f.body, f.account_id, a.store_name FROM feedback f LEFT JOIN accounts a ON a.id=f.account_id ORDER BY f.at DESC LIMIT ?`, [limit]);
  return list.map((r) => ({
    id: n(r.id), at: String(r.at), kind: String(r.kind), score: r.score == null ? null : n(r.score), body: String(r.body),
    author: withIdentity ? String(r.author) : "tim",
    accountId: withIdentity ? String(r.account_id) : "",
    storeName: withIdentity ? String(r.store_name || "") : "",
  }));
}

export async function addFeedback(input: { accountId: string; author: string; kind: string; score: number | null; body: string }) {
  if (input.kind !== "note" && input.kind !== "nps") throw new Error("jenis tidak valid");
  if (input.kind === "nps" && (input.score == null || !Number.isInteger(input.score) || input.score < 0 || input.score > 10)) throw new Error("skor NPS 0-10");
  const body = input.body.trim().slice(0, 2000);
  if (input.kind === "note" && !body) throw new Error("catatan kosong");
  const db = await adminDatabase();
  if (input.accountId && !(await one(db, "SELECT id FROM accounts WHERE id=?", [input.accountId])).id) throw new Error("akun tidak ditemukan");
  await db.execute({ sql: "INSERT INTO feedback(at,account_id,author,kind,score,body) VALUES (?,?,?,?,?,?)", args: [new Date().toISOString(), input.accountId, input.author, input.kind, input.kind === "nps" ? input.score : null, body] });
}

export async function accessLog(limit = 200) {
  const db = await adminDatabase();
  return (await rows(db, "SELECT at, admin_username, action, target, ip FROM access_log ORDER BY id DESC LIMIT ?", [limit]))
    .map((r) => ({ at: String(r.at), admin: String(r.admin_username), action: String(r.action), target: String(r.target), ip: String(r.ip) }));
}

/* ---------- top-selling products (aggregate, anonymous) ---------- */
/** A product is listed only if at least this many stores sold it, so no single warung's sales show through. */
export const MIN_PRODUCT_STORES = 3;
export const PERIODS = [7, 30, 90] as const;

export type ProductFilter = { days?: number; category?: string; city?: string };

export function normalizeProductFilter(sp: { days?: string; category?: string; city?: string }): Required<ProductFilter> {
  const days = PERIODS.includes(Number(sp.days) as (typeof PERIODS)[number]) ? Number(sp.days) : 30;
  const category = (PRODUCT_CATEGORIES as readonly string[]).includes(sp.category ?? "") ? sp.category! : "";
  const city = (sp.city ?? "").slice(0, 80);
  return { days, category, city };
}

/**
 * Top 20 products by units sold across all stores. With a city filter the result is
 * returned only when the city has at least MIN_GROUP_STORES stores (otherwise locked).
 */
export async function topProducts(filter: ProductFilter = {}, now = Date.now()) {
  const { days, category, city } = normalizeProductFilter({ days: String(filter.days ?? 30), category: filter.category, city: filter.city });
  const db = await adminDatabase();
  const groupStores = n((await one(db, `SELECT COUNT(*) v FROM accounts WHERE 1${city ? " AND city=?" : ""}`, city ? [city] : [])).v);
  const base = { days, category, city, groupStores, minGroup: MIN_GROUP_STORES, minProductStores: MIN_PRODUCT_STORES };
  if (city && groupStores < MIN_GROUP_STORES) return { ...base, locked: true as const, products: [], totals: { units: 0, revenue: 0, stores: 0 } };
  const from = now - days * DAY, prevFrom = now - 2 * days * DAY;
  const where = `ps.at>=? AND ps.at<?${category ? " AND ps.category=?" : ""}${city ? " AND a.city=?" : ""}`;
  const args = (a: number, b: number) => [iso(a), iso(b), ...(category ? [category] : []), ...(city ? [city] : [])];
  const join = "FROM product_sales ps JOIN accounts a ON a.id=ps.account_id";
  const cur = await rows(db, `SELECT ps.product_key k, MAX(ps.category) category, SUM(ps.qty) units, SUM(ps.revenue) revenue, COUNT(DISTINCT ps.account_id) stores,
      (SELECT p2.product FROM product_sales p2 WHERE p2.product_key=ps.product_key GROUP BY p2.product ORDER BY COUNT(*) DESC LIMIT 1) name
    ${join} WHERE ${where} GROUP BY ps.product_key HAVING stores>=? ORDER BY units DESC, revenue DESC LIMIT 20`, [...args(from, now), MIN_PRODUCT_STORES]);
  const keys = cur.map((r) => String(r.k));
  const totals = await one(db, `SELECT COALESCE(SUM(ps.qty),0) units, COALESCE(SUM(ps.revenue),0) revenue, COUNT(DISTINCT ps.account_id) stores ${join} WHERE ${where}`, args(from, now));
  const prev = new Map<string, number>();
  const spark = new Map<string, number[]>();
  const BUCKETS = 8, span = (days * DAY) / BUCKETS;
  if (keys.length) {
    const marks = keys.map(() => "?").join(",");
    for (const r of await rows(db, `SELECT ps.product_key k, SUM(ps.qty) units ${join} WHERE ${where} AND ps.product_key IN (${marks}) GROUP BY ps.product_key`, [...args(prevFrom, from), ...keys])) prev.set(String(r.k), n(r.units));
    for (const r of await rows(db, `SELECT ps.product_key k, CAST((julianday(ps.at)-julianday(?))*86400000/? AS INTEGER) b, SUM(ps.qty) units ${join} WHERE ${where} AND ps.product_key IN (${marks}) GROUP BY k, b`, [iso(from), span, ...args(from, now), ...keys])) {
      const list = spark.get(String(r.k)) ?? Array(BUCKETS).fill(0);
      const b = Math.min(BUCKETS - 1, Math.max(0, n(r.b)));
      list[b] += n(r.units);
      spark.set(String(r.k), list);
    }
  }
  const products = cur.map((r, i) => {
    const units = n(r.units), before = prev.get(String(r.k)) ?? 0;
    return {
      rank: i + 1, key: String(r.k), name: String(r.name), category: String(r.category), units, revenue: n(r.revenue), stores: n(r.stores),
      prevUnits: before, trend: before ? (units - before) / before : null, spark: spark.get(String(r.k)) ?? Array(BUCKETS).fill(0),
    };
  });
  return { ...base, locked: false as const, products, totals: { units: n(totals.units), revenue: n(totals.revenue), stores: n(totals.stores) } };
}

/** Per-store breakdown of one product. Per-user data: call only after requireSuperAndAudit(). */
export async function productStores(key: string, filter: ProductFilter = {}, now = Date.now()) {
  const { days, city } = normalizeProductFilter({ days: String(filter.days ?? 30), city: filter.city });
  const db = await adminDatabase();
  const list = await rows(db, `SELECT a.id, a.store_name, a.city, a.province, SUM(ps.qty) units, SUM(ps.revenue) revenue, MAX(ps.at) last, MAX(ps.product) name
    FROM product_sales ps JOIN accounts a ON a.id=ps.account_id
    WHERE ps.product_key=? AND ps.at>=?${city ? " AND a.city=?" : ""} GROUP BY a.id ORDER BY units DESC`, [key, iso(now - days * DAY), ...(city ? [city] : [])]);
  return list.map((r) => ({ id: String(r.id), storeName: String(r.store_name), city: String(r.city), province: String(r.province), units: n(r.units), revenue: n(r.revenue), last: String(r.last), name: String(r.name) }));
}

/* ---------- regions (aggregate per city) ---------- */
export async function regions(now = Date.now()) {
  const db = await adminDatabase();
  const d7 = iso(now - 7 * DAY), d30 = iso(now - 30 * DAY);
  const list = await rows(db, `SELECT a.city, MAX(a.province) province, COUNT(*) stores,
      SUM(a.lat IS NOT NULL) pinned, AVG(a.lat) lat, AVG(a.lng) lng,
      SUM(EXISTS(SELECT 1 FROM events e WHERE e.account_id=a.id AND e.at>=?)) active7,
      SUM(a.activated_at<>'') activated,
      SUM(a.plan='pro') pro,
      (SELECT COUNT(*) FROM events e JOIN accounts b ON b.id=e.account_id WHERE b.city=a.city AND e.at>=?) events30,
      (SELECT COALESCE(SUM(ps.revenue),0) FROM product_sales ps JOIN accounts b ON b.id=ps.account_id WHERE b.city=a.city AND ps.at>=?) sales30
    FROM accounts a GROUP BY a.city ORDER BY stores DESC, a.city`, [d7, d30, d30]);
  const cities = list.map((r) => {
    const city = String(r.city);
    const known = CITIES[city];
    const lat = r.lat == null ? known?.[1] ?? null : n(r.lat);
    const lng = r.lng == null ? known?.[2] ?? null : n(r.lng);
    return {
      city: city || "(belum diisi)", rawCity: city, province: String(r.province || known?.[0] || ""), stores: n(r.stores), pinned: n(r.pinned), active7: n(r.active7),
      activated: n(r.activated), pro: n(r.pro), events30: n(r.events30), sales30: n(r.sales30), lat, lng,
      productsAvailable: city !== "" && n(r.stores) >= MIN_GROUP_STORES,
    };
  });
  const provinces = new Map<string, { province: string; stores: number; active7: number; cities: number }>();
  for (const c of cities) {
    const key = c.province || "(belum diisi)";
    const p = provinces.get(key) ?? { province: key, stores: 0, active7: 0, cities: 0 };
    p.stores += c.stores; p.active7 += c.active7; p.cities++;
    provinces.set(key, p);
  }
  return { cities, provinces: [...provinces.values()].sort((a, b) => b.stores - a.stores), minGroup: MIN_GROUP_STORES };
}
