/*
 * Pure calculation and formatting for the weekly Sebut AI summary.
 * No personal data is selected by loadWeeklyData: only internal IDs for joining,
 * timestamps, amounts, and status flags. Formatted output contains aggregates only.
 */
import { homedir } from "node:os";
import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

export const DAY_MS = 86_400_000;
export const WIB_OFFSET_MS = 7 * 3_600_000;
export const RETENTION_DAYS = 7;

const MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function parseMs(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value !== "string" || !value.trim()) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

export function wibDayStartMs(ms: number): number {
  return Math.floor((ms + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
}

export function wibDayKey(ms: number): string {
  return new Date(ms + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatWibDate(ms: number): string {
  const d = new Date(ms + WIB_OFFSET_MS);
  return `${pad2(d.getUTCDate())} ${MONTHS_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function formatWibDateTime(ms: number): string {
  const d = new Date(ms + WIB_OFFSET_MS);
  return `${formatWibDate(ms)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} WIB`;
}

export function wibPeriods(nowMs: number) {
  const todayStart = wibDayStartMs(nowMs);
  const current = { start: todayStart - 6 * DAY_MS, end: todayStart + DAY_MS };
  const previous = { start: current.start - 7 * DAY_MS, end: current.start };
  return { current, previous };
}

export interface WeeklyUserRow {
  id: string;
  createdAt: string;
}
export interface WeeklyStoreRow {
  id: string;
  userId: string;
  isDemo: boolean;
}
export interface WeeklyProfileRow {
  storeId: string;
  onboardingComplete: boolean;
}
export interface WeeklyTransactionRow {
  storeId: string;
  atUtc: string;
  type: string;
  isDemo: boolean;
  reviewStatus: string;
}
export interface WeeklyPaymentRow {
  storeId: string;
  amount: number;
  status: string;
  reviewedAt: string;
}
export interface WeeklyGrantRow {
  storeId: string;
  kind: string;
  status: string;
  createdAt: string;
}

export interface RawWeeklyData {
  users: WeeklyUserRow[] | null;
  stores: WeeklyStoreRow[] | null;
  profiles: WeeklyProfileRow[] | null;
  transactions: WeeklyTransactionRow[] | null;
  payments: WeeklyPaymentRow[] | null;
  grants: WeeklyGrantRow[] | null;
  adminCount: number | null;
  adminDisabledCount: number | null;
  demoAccounts: number | null;
  demoPayments: number | null;
}

export interface WeeklyOptions {
  adminCustomerIds?: Iterable<string>;
  testUserIds?: Iterable<string>;
}

export interface NonPayAccess {
  voucher: number;
  referral: number;
  admin: number;
}

export interface FunnelMetrics {
  registered: number;
  onboarded: number;
  firstSale: number;
  day7Retained: number;
  day7Eligible: number;
  paid: number;
}

export interface BucketMetrics {
  newUsers: number;
  firstSaleUsers: number;
  preSignupSaleUsers: number;
  medianDaysToFirstSale: number | null;
  day7Eligible: number;
  day7Retained: number;
  activeUsers: number;
  approvedPayments: number;
  approvedAmount: number;
  funnel: FunnelMetrics;
  grants: NonPayAccess;
}

export interface DataQuality {
  demoStores: number;
  demoUsers: number;
  demoTransactionsFlag: number;
  demoStoreTransactions: number;
  excludedAdminUsers: number;
  excludedTestUsers: number;
  invalidTransactions: number;
  nonSaleTransactions: number;
  orphanTransactions: number;
  excludedOwnerTransactions: number;
  invalidTransactionTimes: number;
  invalidUserTimes: number;
  pendingPayments: number;
  rejectedPayments: number;
  demoApprovedPayments: number;
  excludedApprovedPayments: number;
  orphanApprovedPayments: number;
  approvedUnknownDateCount: number;
  approvedUnknownDateAmount: number;
  missingTables: string[];
}

export interface RecordedTables {
  users: boolean;
  stores: boolean;
  profiles: boolean;
  transactions: boolean;
  payments: boolean;
  grants: boolean;
  admin: boolean;
  demoAccounts: boolean;
  demoPayments: boolean;
}

export interface WeeklySummary {
  nowMs: number;
  currentWindow: { startMs: number; endMs: number };
  previousWindow: { startMs: number; endMs: number };
  current: BucketMetrics;
  previous: BucketMetrics;
  total: BucketMetrics;
  recorded: RecordedTables;
  quality: DataQuality;
  adminCount: number | null;
  adminDisabledCount: number | null;
  demoAccounts: number | null;
  demoPayments: number | null;
}

interface Window {
  start: number;
  end: number;
}

interface UserState {
  id: string;
  createdMs: number;
  onboarded: boolean;
  saleTimes: number[];
  firstSaleAfterMs: number | null;
  hasPreSignupSale: boolean;
  day7Eligible: boolean;
  day7Retained: boolean;
  paid: boolean;
}

interface ApprovedPayment {
  storeId: string;
  amount: number;
  reviewedMs: number;
}

interface ActiveGrant {
  kind: keyof NonPayAccess;
  createdMs: number;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

const inWindow = (ms: number, w: Window) => ms >= w.start && ms < w.end;
const isInvalidReview = (status: string) => status === "pending" || status === "discarded";

function countNonPay(grants: ActiveGrant[], w?: Window): NonPayAccess {
  const result: NonPayAccess = { voucher: 0, referral: 0, admin: 0 };
  for (const g of grants) {
    if (w && !inWindow(g.createdMs, w)) continue;
    result[g.kind] += 1;
  }
  return result;
}

function countPayments(payments: ApprovedPayment[], w?: Window): { count: number; amount: number } {
  let count = 0;
  let amount = 0;
  for (const p of payments) {
    if (w && !(Number.isFinite(p.reviewedMs) && inWindow(p.reviewedMs, w))) continue;
    count += 1;
    amount += p.amount;
  }
  return { count, amount };
}

export function computeWeeklySummary(raw: RawWeeklyData, nowMs: number, options: WeeklyOptions = {}): WeeklySummary {
  const periods = wibPeriods(nowMs);
  const adminCustomer = new Set(options.adminCustomerIds ?? []);
  const testUsers = new Set(options.testUserIds ?? []);

  const usersRows = raw.users ?? [];
  const storesRows = raw.stores ?? [];
  const profilesRows = raw.profiles ?? [];
  const txRows = raw.transactions ?? [];
  const paymentRows = raw.payments ?? [];
  const grantRows = raw.grants ?? [];

  const storeById = new Map(storesRows.map((s) => [s.id, s]));
  const demoStoreRows = storesRows.filter((s) => s.isDemo);
  const demoStoreIds = new Set(demoStoreRows.map((s) => s.id));
  const demoUserIds = new Set(demoStoreRows.map((s) => s.userId).filter(Boolean));
  const excludedUserIds = new Set<string>([...adminCustomer, ...testUsers, ...demoUserIds]);
  const excludedStoreIds = new Set<string>();
  for (const store of storesRows) {
    if (store.isDemo || excludedUserIds.has(store.userId)) excludedStoreIds.add(store.id);
  }

  const quality: DataQuality = {
    demoStores: demoStoreRows.length,
    demoUsers: usersRows.filter((u) => demoUserIds.has(u.id)).length,
    demoTransactionsFlag: 0,
    demoStoreTransactions: 0,
    excludedAdminUsers: usersRows.filter((u) => adminCustomer.has(u.id)).length,
    excludedTestUsers: usersRows.filter((u) => testUsers.has(u.id)).length,
    invalidTransactions: 0,
    nonSaleTransactions: 0,
    orphanTransactions: 0,
    excludedOwnerTransactions: 0,
    invalidTransactionTimes: 0,
    invalidUserTimes: 0,
    pendingPayments: 0,
    rejectedPayments: 0,
    demoApprovedPayments: 0,
    excludedApprovedPayments: 0,
    orphanApprovedPayments: 0,
    approvedUnknownDateCount: 0,
    approvedUnknownDateAmount: 0,
    missingTables: [],
  };

  const recorded: RecordedTables = {
    users: raw.users !== null,
    stores: raw.stores !== null,
    profiles: raw.profiles !== null,
    transactions: raw.transactions !== null,
    payments: raw.payments !== null,
    grants: raw.grants !== null,
    admin: raw.adminCount !== null,
    demoAccounts: raw.demoAccounts !== null,
    demoPayments: raw.demoPayments !== null,
  };
  const missing: [keyof RecordedTables, string][] = [
    ["users", "users"],
    ["stores", "stores"],
    ["profiles", "store_profiles"],
    ["transactions", "transactions"],
    ["payments", "payment_submissions"],
    ["grants", "access_grants"],
    ["admin", "admin_users"],
    ["demoAccounts", "accounts"],
    ["demoPayments", "payments"],
  ];
  for (const [key, table] of missing) if (!recorded[key]) quality.missingTables.push(table);

  const states: UserState[] = [];
  for (const user of usersRows) {
    if (excludedUserIds.has(user.id)) continue;
    const createdMs = parseMs(user.createdAt);
    if (!Number.isFinite(createdMs)) {
      quality.invalidUserTimes += 1;
      continue;
    }
    states.push({
      id: user.id,
      createdMs,
      onboarded: false,
      saleTimes: [],
      firstSaleAfterMs: null,
      hasPreSignupSale: false,
      day7Eligible: false,
      day7Retained: false,
      paid: false,
    });
  }
  const stateById = new Map(states.map((s) => [s.id, s]));

  for (const profile of profilesRows) {
    if (!profile.onboardingComplete) continue;
    const store = storeById.get(profile.storeId);
    if (!store || excludedStoreIds.has(store.id)) continue;
    const state = stateById.get(store.userId);
    if (state) state.onboarded = true;
  }

  if (raw.transactions !== null && raw.stores !== null && raw.users !== null) {
    for (const tx of txRows) {
      if (tx.isDemo) {
        quality.demoTransactionsFlag += 1;
        continue;
      }
      const atMs = parseMs(tx.atUtc);
      if (!Number.isFinite(atMs)) {
        quality.invalidTransactionTimes += 1;
        continue;
      }
      const store = storeById.get(tx.storeId);
      if (!store) {
        quality.orphanTransactions += 1;
        continue;
      }
      if (demoStoreIds.has(store.id)) {
        quality.demoStoreTransactions += 1;
        continue;
      }
      if (isInvalidReview(tx.reviewStatus)) {
        quality.invalidTransactions += 1;
        continue;
      }
      if (tx.type !== "sale") {
        quality.nonSaleTransactions += 1;
        continue;
      }
      const state = stateById.get(store.userId);
      if (!state) {
        quality.excludedOwnerTransactions += 1;
        continue;
      }
      state.saleTimes.push(atMs);
    }
  }

  for (const state of states) {
    state.saleTimes.sort((a, b) => a - b);
    state.firstSaleAfterMs = state.saleTimes.find((t) => t >= state.createdMs) ?? null;
    state.hasPreSignupSale = state.saleTimes.some((t) => t < state.createdMs);
    state.day7Eligible = nowMs - state.createdMs >= RETENTION_DAYS * DAY_MS;
    state.day7Retained = state.day7Eligible && state.saleTimes.some((t) => t >= state.createdMs + RETENTION_DAYS * DAY_MS);
  }

  const approvedPayments: ApprovedPayment[] = [];
  if (raw.payments !== null && raw.stores !== null) {
    for (const payment of paymentRows) {
      if (payment.status === "pending") {
        quality.pendingPayments += 1;
        continue;
      }
      if (payment.status === "rejected") {
        quality.rejectedPayments += 1;
        continue;
      }
      if (payment.status !== "approved") continue;
      if (excludedStoreIds.has(payment.storeId)) {
        quality.excludedApprovedPayments += 1;
        if (demoStoreIds.has(payment.storeId)) quality.demoApprovedPayments += 1;
        continue;
      }
      const amount = Number.isFinite(Number(payment.amount)) ? Math.max(0, Number(payment.amount)) : 0;
      const reviewedMs = parseMs(payment.reviewedAt);
      const store = storeById.get(payment.storeId);
      if (!store) quality.orphanApprovedPayments += 1;
      else {
        const state = stateById.get(store.userId);
        if (state) state.paid = true;
      }
      if (!Number.isFinite(reviewedMs)) {
        quality.approvedUnknownDateCount += 1;
        quality.approvedUnknownDateAmount += amount;
      }
      approvedPayments.push({ storeId: payment.storeId, amount, reviewedMs });
    }
  }

  const activeGrants: ActiveGrant[] = [];
  if (raw.grants !== null && raw.stores !== null) {
    for (const grant of grantRows) {
      if (grant.status !== "active") continue;
      const kind: keyof NonPayAccess | null =
        grant.kind === "voucher" ? "voucher"
          : grant.kind === "referral_invite" || grant.kind === "referral_reward" ? "referral"
            : grant.kind === "admin_extend" ? "admin"
              : null;
      if (!kind) continue;
      if (!storeById.has(grant.storeId) || excludedStoreIds.has(grant.storeId)) continue;
      const createdMs = parseMs(grant.createdAt);
      if (!Number.isFinite(createdMs)) continue;
      activeGrants.push({ kind, createdMs });
    }
  }

  const buildBucket = (
    cohort: UserState[],
    activeUsers: number,
    pay: { count: number; amount: number },
    grants: NonPayAccess,
  ): BucketMetrics => {
    const durations: number[] = [];
    for (const state of cohort) {
      if (state.firstSaleAfterMs === null) continue;
      durations.push((state.firstSaleAfterMs - state.createdMs) / DAY_MS);
    }
    const day7Eligible = cohort.filter((s) => s.day7Eligible).length;
    const day7Retained = cohort.filter((s) => s.day7Retained).length;
    const onboarded = cohort.filter((s) => s.onboarded).length;
    const firstSaleUsers = durations.length;
    const paid = cohort.filter((s) => s.paid).length;
    return {
      newUsers: cohort.length,
      firstSaleUsers,
      preSignupSaleUsers: cohort.filter((s) => s.hasPreSignupSale).length,
      medianDaysToFirstSale: median(durations),
      day7Eligible,
      day7Retained,
      activeUsers,
      approvedPayments: pay.count,
      approvedAmount: pay.amount,
      funnel: {
        registered: cohort.length,
        onboarded,
        firstSale: firstSaleUsers,
        day7Retained,
        day7Eligible,
        paid,
      },
      grants,
    };
  };

  const cohortIn = (w: Window) => states.filter((s) => inWindow(s.createdMs, w));
  const activeIn = (w: Window) => states.filter((s) => s.saleTimes.some((t) => inWindow(t, w))).length;

  const current = buildBucket(
    cohortIn(periods.current),
    activeIn(periods.current),
    countPayments(approvedPayments, periods.current),
    countNonPay(activeGrants, periods.current),
  );
  const previous = buildBucket(
    cohortIn(periods.previous),
    activeIn(periods.previous),
    countPayments(approvedPayments, periods.previous),
    countNonPay(activeGrants, periods.previous),
  );
  const total = buildBucket(
    states,
    states.filter((s) => s.saleTimes.length > 0).length,
    countPayments(approvedPayments),
    countNonPay(activeGrants),
  );

  return {
    nowMs,
    currentWindow: { startMs: periods.current.start, endMs: periods.current.end },
    previousWindow: { startMs: periods.previous.start, endMs: periods.previous.end },
    current,
    previous,
    total,
    recorded,
    quality,
    adminCount: raw.adminCount,
    adminDisabledCount: raw.adminDisabledCount,
    demoAccounts: raw.demoAccounts,
    demoPayments: raw.demoPayments,
  };
}

function formatNumber(value: number): string {
  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatRupiah(value: number): string {
  return `Rp${formatNumber(value)}`;
}

function formatMedian(value: number | null): string {
  if (value === null) return "belum ada";
  return `${value.toFixed(1).replace(".", ",")} hari`;
}

function formatPercent(numerator: number, denominator: number): string {
  if (denominator <= 0) return "0% dari daftar";
  return `${Math.round((numerator / denominator) * 100)}% dari daftar`;
}

function day7Text(bucket: BucketMetrics): string {
  if (bucket.day7Eligible === 0) return "belum ada yang lewat 7 hari";
  const percent = Math.round((bucket.day7Retained / bucket.day7Eligible) * 100);
  return `${formatNumber(bucket.day7Retained)} dari ${formatNumber(bucket.day7Eligible)} pengguna memenuhi syarat (${percent}%)`;
}

function formatTable(rows: string[][]): string[] {
  const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => row[col].length)));
  return rows.map((row) => "   " + row.map((cell, col) => (col === row.length - 1 ? cell : cell.padEnd(widths[col] + 2))).join(""));
}

export function formatWeeklySummary(summary: WeeklySummary): string {
  const { current, previous, total, recorded, quality } = summary;
  const lines: string[] = [];
  const missing = (keys: (keyof RecordedTables)[]) =>
    keys.filter((key) => !recorded[key]).map((key) => ({
      users: "users", stores: "stores", profiles: "store_profiles", transactions: "transactions",
      payments: "payment_submissions", grants: "access_grants", admin: "admin_users",
      demoAccounts: "accounts", demoPayments: "payments",
    })[key]);

  lines.push("Ringkasan mingguan Sebut AI");
  lines.push(`Dibuat: ${formatWibDateTime(summary.nowMs)}`);
  lines.push(`Jendela 7 hari terakhir: ${formatWibDateTime(summary.currentWindow.startMs)} sampai ${formatWibDateTime(summary.currentWindow.endMs - 1)}`);
  lines.push(`Jendela 7 hari sebelumnya: ${formatWibDateTime(summary.previousWindow.startMs)} sampai ${formatWibDateTime(summary.previousWindow.endMs - 1)}`);
  lines.push("Zona waktu: WIB (UTC+7). Sumber: database production, hanya baca.");
  lines.push("");

  lines.push("1. Pengguna baru daftar");
  if (!recorded.users) {
    lines.push("   belum terekam (tabel users belum tersedia)");
  } else {
    lines.push(`   7 hari terakhir: ${formatNumber(current.newUsers)}`);
    lines.push(`   7 hari sebelumnya: ${formatNumber(previous.newUsers)}`);
    lines.push(`   Total: ${formatNumber(total.newUsers)}`);
  }
  lines.push("");

  lines.push("2. Penjualan pertama setelah daftar dan median waktu sejak daftar");
  const missingSection2 = missing(["users", "stores", "transactions"]);
  if (missingSection2.length) {
    lines.push(`   belum terekam (tabel ${missingSection2.join(", ")} belum tersedia)`);
  } else {
    lines.push(`   7 hari terakhir: ${formatNumber(current.firstSaleUsers)} dari ${formatNumber(current.newUsers)} pengguna baru; median: ${formatMedian(current.medianDaysToFirstSale)}`);
    lines.push(`   7 hari sebelumnya: ${formatNumber(previous.firstSaleUsers)} dari ${formatNumber(previous.newUsers)} pengguna baru; median: ${formatMedian(previous.medianDaysToFirstSale)}`);
    lines.push(`   Total: ${formatNumber(total.firstSaleUsers)} dari ${formatNumber(total.newUsers)} pengguna; median: ${formatMedian(total.medianDaysToFirstSale)}`);
    if (total.preSignupSaleUsers > 0) {
      lines.push(`   Catatan: penjualan bertanggal sebelum daftar: 7 hari terakhir ${formatNumber(current.preSignupSaleUsers)}, sebelumnya ${formatNumber(previous.preSignupSaleUsers)}, total ${formatNumber(total.preSignupSaleUsers)}. Tanggal daftar asli data lama belum terekam; tidak dihitung sebagai penjualan pertama setelah daftar.`);
    }
  }
  lines.push("");

  lines.push("3. Masih menjual pada hari ke 7 atau sesudahnya");
  const missingSection3 = missing(["users", "stores", "transactions"]);
  if (missingSection3.length) {
    lines.push(`   belum terekam (tabel ${missingSection3.join(", ")} belum tersedia)`);
  } else {
    lines.push(`   7 hari terakhir: ${day7Text(current)}`);
    lines.push(`   7 hari sebelumnya: ${day7Text(previous)}`);
    lines.push(`   Total: ${day7Text(total)}`);
    lines.push("   Dasar: hanya pengguna yang sudah lewat 7 hari sejak daftar; dihitung bila ada penjualan nyata pada hari ke 7 atau sesudahnya.");
  }
  lines.push("");

  lines.push("4. Pengguna aktif (minimal satu penjualan nyata)");
  const missingSection4 = missing(["users", "stores", "transactions"]);
  if (missingSection4.length) {
    lines.push(`   belum terekam (tabel ${missingSection4.join(", ")} belum tersedia)`);
  } else {
    lines.push(`   7 hari terakhir: ${formatNumber(current.activeUsers)}`);
    lines.push(`   7 hari sebelumnya: ${formatNumber(previous.activeUsers)}`);
    lines.push(`   Total pernah aktif menjual: ${formatNumber(total.activeUsers)}`);
  }
  lines.push("");

  lines.push("5. Pembayaran disetujui");
  if (!recorded.payments) {
    lines.push("   belum terekam (tabel payment_submissions belum tersedia)");
  } else {
    lines.push(`   7 hari terakhir: ${formatNumber(current.approvedPayments)} pembayaran; total ${formatRupiah(current.approvedAmount)}`);
    lines.push(`   7 hari sebelumnya: ${formatNumber(previous.approvedPayments)} pembayaran; total ${formatRupiah(previous.approvedAmount)}`);
    lines.push(`   Total: ${formatNumber(total.approvedPayments)} pembayaran; total ${formatRupiah(total.approvedAmount)}`);
    lines.push("   Dasar: payment_submissions berstatus approved pada tanggal disetujui (reviewed_at), toko demo tidak dihitung. Voucher, referral, perpanjangan admin, dan data contoh tidak dihitung sebagai pembayaran.");
    if (quality.approvedUnknownDateCount > 0) {
      lines.push(`   Catatan: ${formatNumber(quality.approvedUnknownDateCount)} pembayaran disetujui (${formatRupiah(quality.approvedUnknownDateAmount)}) belum punya tanggal disetujui (belum terekam); masuk total, tidak masuk jendela mingguan.`);
    }
  }
  lines.push("   Akses non-bayar (tidak dihitung sebagai pembayaran):");
  if (!recorded.grants) {
    lines.push("   belum terekam (tabel access_grants belum tersedia)");
  } else {
    lines.push(`   Voucher: total ${formatNumber(total.grants.voucher)} (7 hari terakhir: ${formatNumber(current.grants.voucher)}; sebelumnya: ${formatNumber(previous.grants.voucher)})`);
    lines.push(`   Referral: total ${formatNumber(total.grants.referral)} (7 hari terakhir: ${formatNumber(current.grants.referral)}; sebelumnya: ${formatNumber(previous.grants.referral)})`);
    lines.push(`   Perpanjangan admin: total ${formatNumber(total.grants.admin)} (7 hari terakhir: ${formatNumber(current.grants.admin)}; sebelumnya: ${formatNumber(previous.grants.admin)})`);
  }
  lines.push("");

  lines.push("6. Titik bocor funnel (kohort pendaftaran)");
  const missingSection6 = missing(["users", "stores", "profiles", "transactions", "payments"]);
  if (missingSection6.length) {
    lines.push(`   belum terekam (tabel ${missingSection6.join(", ")} belum tersedia)`);
  } else {
    const funnelCells = (b: BucketMetrics) => {
      const f = b.funnel;
      return [
        formatNumber(f.registered),
        `${formatNumber(f.onboarded)} (${formatPercent(f.onboarded, f.registered)})`,
        `${formatNumber(f.firstSale)} (${formatPercent(f.firstSale, f.registered)})`,
        `${formatNumber(f.day7Retained)} dari ${formatNumber(f.day7Eligible)} syarat`,
        `${formatNumber(f.paid)} (${formatPercent(f.paid, f.registered)})`,
      ];
    };
    const c = funnelCells(current);
    const p = funnelCells(previous);
    const t = funnelCells(total);
    const rows: string[][] = [
      ["Tahap", "7 hari terakhir", "7 hari sebelumnya", "Total"],
      ["Daftar", c[0], p[0], t[0]],
      ["Onboarding selesai", c[1], p[1], t[1]],
      ["Penjualan pertama", c[2], p[2], t[2]],
      ["Aktif hari 7", c[3], p[3], t[3]],
      ["Bayar", c[4], p[4], t[4]],
    ];
    lines.push(...formatTable(rows));
    lines.push("   Persentase dihitung terhadap jumlah daftar. Syarat aktif hari 7 = tanggal daftar sudah lewat 7 hari pada saat laporan dibuat.");
  }
  lines.push("");

  lines.push("Pengecualian dan kualitas data");
  if (recorded.admin) {
    lines.push(`- Akun admin: ${formatNumber(summary.adminCount ?? 0)} akun di tabel admin_users (${formatNumber(summary.adminDisabledCount ?? 0)} nonaktif), tabel terpisah dan tidak dihitung sebagai pengguna; ${formatNumber(quality.excludedAdminUsers)} akun pengguna dikecualikan lewat env RINGKASAN_ADMIN_USER_IDS.`);
  } else {
    lines.push("- Akun admin: belum terekam (tabel admin_users belum tersedia).");
  }
  lines.push(`- Akun tes: penanda akun tes di database belum terekam. ${formatNumber(quality.excludedTestUsers)} akun pengguna dikecualikan lewat env RINGKASAN_TEST_USER_IDS. Cara membedakan: isi env RINGKASAN_TEST_USER_IDS dengan ID pengguna tes atau tandai tokonya demo lewat admin.`);
  const demoAccountsText = summary.demoAccounts === null ? "belum terekam" : `${formatNumber(summary.demoAccounts)} baris`;
  const demoPaymentsText = summary.demoPayments === null ? "belum terekam" : `${formatNumber(summary.demoPayments)} baris`;
  lines.push(`- Data contoh: ${formatNumber(quality.demoStores)} toko demo (stores.is_demo=1) dan ${formatNumber(quality.demoUsers)} pengguna bertoko demo dikecualikan; transaksi demo dikecualikan ${formatNumber(quality.demoTransactionsFlag + quality.demoStoreTransactions)} (flag transaksi ${formatNumber(quality.demoTransactionsFlag)}, toko demo ${formatNumber(quality.demoStoreTransactions)}). Tabel contoh admin accounts: ${demoAccountsText}; payments: ${demoPaymentsText} (tidak dipakai).`);
  lines.push(`- Transaksi tidak valid (pending atau discarded): ${formatNumber(quality.invalidTransactions)} dikecualikan. Transaksi bukan penjualan (belanja modal, operasional, staff meal): ${formatNumber(quality.nonSaleTransactions)} tidak dihitung sebagai penjualan.`);
  lines.push(`- Transaksi tanpa toko: ${formatNumber(quality.orphanTransactions)}; transaksi milik akun yang dikecualikan: ${formatNumber(quality.excludedOwnerTransactions)}; waktu transaksi tidak valid: ${formatNumber(quality.invalidTransactionTimes)}; waktu daftar tidak valid: ${formatNumber(quality.invalidUserTimes)}.`);
  lines.push(`- Pembayaran: ${formatNumber(quality.pendingPayments)} menunggu dicek, ${formatNumber(quality.rejectedPayments)} ditolak, ${formatNumber(quality.excludedApprovedPayments)} disetujui milik toko demo atau akun yang dikecualikan (${formatNumber(quality.demoApprovedPayments)} di toko demo), ${formatNumber(quality.orphanApprovedPayments)} disetujui tanpa toko.`);
  lines.push(`- Akses non-bayar dihitung dari access_grants aktif berjenis voucher, referral_invite, referral_reward, atau admin_extend; bukan pembayaran.`);
  lines.push(`- Tabel belum tersedia: ${quality.missingTables.length ? quality.missingTables.join(", ") : "tidak ada"}.`);
  lines.push("- Datanya belum terekam: penanda akun tes di database; tanggal daftar asli untuk penjualan data lama yang bertanggal sebelum daftar; tanggal setuju pembayaran lama bila kosong.");
  lines.push("");

  lines.push("Cara mencocokkan dengan dashboard admin (/admin)");
  lines.push("- Akun terdaftar = Total Daftar. Toko siap = Onboarding selesai. Toko aktif 7 hari = Pengguna aktif 7 hari terakhir.");
  lines.push("- Pemasukan QRIS = Total Pembayaran Disetujui (hanya payment_submissions approved, toko demo tidak dihitung).");
  lines.push("- Funnel admin memakai transaksi valid apa pun (termasuk pengeluaran dan data lama sebelum tanggal daftar) dan membatasi median minimal 0 hari; ringkasan ini memakai penjualan nyata setelah tanggal daftar.");
  lines.push("- Jika env RINGKASAN_ADMIN_USER_IDS atau RINGKASAN_TEST_USER_IDS diisi, angka bisa lebih kecil dari dashboard karena dashboard hanya mengecualikan toko demo.");

  return lines.join("\n") + "\n";
}

export function writeSummaryFile(text: string, nowMs: number, outDir?: string): string {
  const dir = outDir || process.env.RINGKASAN_OUT_DIR || path.join(homedir(), "Downloads", "mandor", "sebut-ai", "ringkasan");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${wibDayKey(nowMs)}.txt`);
  writeFileSync(file, text, "utf8");
  return file;
}

export interface SqlExecutor {
  execute(query: string | { sql: string; args?: (string | number | null)[] }): Promise<{ rows: Array<Record<string, unknown>> }>;
}

function parseOnboarding(value: unknown): boolean {
  try {
    const parsed = JSON.parse(String(value ?? "{}")) as { onboardingComplete?: boolean };
    return parsed.onboardingComplete === true;
  } catch {
    return false;
  }
}

/** Loads only non-personal join keys and aggregate inputs inside a read-only transaction. */
export async function loadWeeklyData(tx: SqlExecutor): Promise<RawWeeklyData> {
  const tablesRes = await tx.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  const tables = new Set(tablesRes.rows.map((row) => String(row.name)));
  const countTable = async (table: string): Promise<number | null> => {
    if (!tables.has(table)) return null;
    const res = await tx.execute(`SELECT count(*) AS n FROM ${table}`);
    return Number(res.rows[0]?.n ?? 0);
  };

  const users = tables.has("users")
    ? (await tx.execute("SELECT id, created_at FROM users")).rows.map((row) => ({ id: String(row.id), createdAt: String(row.created_at ?? "") }))
    : null;
  const stores = tables.has("stores")
    ? (await tx.execute("SELECT id, user_id, COALESCE(is_demo,0) AS is_demo FROM stores")).rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id ?? ""), isDemo: Number(row.is_demo) === 1,
    }))
    : null;
  const profiles = tables.has("store_profiles")
    ? (await tx.execute("SELECT store_id, value FROM store_profiles")).rows.map((row) => ({
      storeId: String(row.store_id), onboardingComplete: parseOnboarding(row.value),
    }))
    : null;
  const transactions = tables.has("transactions")
    ? (await tx.execute("SELECT store_id, at_utc, type, COALESCE(is_demo,0) AS is_demo, COALESCE(review_status,'') AS review_status FROM transactions")).rows.map((row) => ({
      storeId: String(row.store_id ?? ""),
      atUtc: String(row.at_utc ?? ""),
      type: String(row.type ?? ""),
      isDemo: Number(row.is_demo) === 1,
      reviewStatus: String(row.review_status ?? ""),
    }))
    : null;
  const payments = tables.has("payment_submissions")
    ? (await tx.execute("SELECT store_id, amount, status, reviewed_at FROM payment_submissions")).rows.map((row) => ({
      storeId: String(row.store_id ?? ""),
      amount: Number(row.amount ?? 0),
      status: String(row.status ?? ""),
      reviewedAt: String(row.reviewed_at ?? ""),
    }))
    : null;
  const grants = tables.has("access_grants")
    ? (await tx.execute("SELECT store_id, kind, status, created_at FROM access_grants")).rows.map((row) => ({
      storeId: String(row.store_id ?? ""),
      kind: String(row.kind ?? ""),
      status: String(row.status ?? ""),
      createdAt: String(row.created_at ?? ""),
    }))
    : null;

  let adminCount: number | null = null;
  let adminDisabledCount: number | null = null;
  if (tables.has("admin_users")) {
    const res = await tx.execute("SELECT COALESCE(SUM(CASE WHEN disabled=0 THEN 1 ELSE 0 END),0) AS active, COALESCE(SUM(CASE WHEN disabled=1 THEN 1 ELSE 0 END),0) AS disabled FROM admin_users");
    adminCount = Number(res.rows[0]?.active ?? 0);
    adminDisabledCount = Number(res.rows[0]?.disabled ?? 0);
  }

  return {
    users, stores, profiles, transactions, payments, grants,
    adminCount, adminDisabledCount,
    demoAccounts: await countTable("accounts"),
    demoPayments: await countTable("payments"),
  };
}
