import type { VoiceSubmission, VoiceSaveResult } from "./voice-submission";
/** Shared contract between the frontend and the Petung AI backend. See /docs/API.md at repo root. */

export type MenuCategory = "nasi" | "lauk" | "sayur" | "minuman" | "tambahan";

export interface MenuItem {
  id: string;
  name: string;
  price: number; // rupiah
  category: MenuCategory;
  /** spoken variants used for matching, lowercase */
  aliases: string[];
  /** archived items stay addressable by historical transaction lines */
  active?: boolean;
  archivedAt?: string;
}

export interface LineItem {
  menuId?: string; // set for menu items, empty for belanja items
  name: string;
  qty: number;
  unit?: string; // "kg", "ikat", "porsi" ...
  price: number; // unit price, rupiah
}

export type TxType = "sale" | "staff_meal" | "belanja_modal" | "operasional";
export type TxSource = "kasir" | "voice" | "receipt" | "manual";

export interface Transaction {
  id: string;
  createdAt: string; // server insertion time, independent of business date
  type: TxType;
  at: string; // ISO timestamp
  items: LineItem[];
  total: number;
  source: TxSource;
  note?: string;
  transcript?: string;
  paymentMethod?: "tunai" | "qris";
  /** auto-captured owner speech must be reviewed before it counts */
  reviewStatus?: "pending" | "confirmed" | "discarded";
  unmatched?: string[];
  /** generated sample history, never mixed into a configured real store close */
  isDemo?: boolean;
  /** stable key used to make owner batch retries idempotent */
  batchId?: string;
  batchSummary?: string;
  /** active catalog snapshot used to canonicalize review prices */
  catalog?: MenuItem[];
}

export type NewTransaction = Omit<Transaction, "id" | "total" | "createdAt"> & { total?: number };

export interface ParsedOrder {
  /** Total computed by the server from canonical menu prices. */
  total: number;
  /** "sale" by default; "staff_meal" when the speaker mentions karyawan/konsumsi */
  kind: "sale" | "staff_meal";
  items: LineItem[];
  /** words the parser could not map to the menu */
  unmatched: string[];
}

export interface RecentContextTx {
  id: string;
  secondsAgo: number;
  summary: string;
  paymentMethod?: "tunai" | "qris";
}

export interface OwnerBatchTransaction {
  summary: string;
  kind: "sale" | "staff_meal";
  paymentMethod?: "tunai" | "qris";
  items: LineItem[];
  total: number;
  unmatched: string[];
}

export interface OwnerBatchResult extends ParsedOrder {
  batchId: string;
  summary: string;
  paymentMethod?: "tunai" | "qris";
  /** Multiple distinct transactions overheard in the same rush-hour batch. */
  transactions?: OwnerBatchTransaction[];
  /** Set when the batch is a handover/payment repeat of a recent transaction (no new sale). */
  duplicateOfId?: string;
}

export interface TranscribeResult {
  ignored?: boolean;
  text: string;
  language: string;
  /** Which backend answered: groq, or the owner's server (also when groq has no key). */
  provider?: string;
  fallback?: boolean;
  /** True when Whisper acoustic confidence was borderline (heavy music/noise). */
  lowConfidence?: boolean;
  avgLogprob?: number;
  noSpeechProb?: number;
  droppedSegments?: number;
}

export type ReceiptCategory = "belanja_modal" | "operasional";

export interface ReceiptItem extends LineItem {
  /** Per-line expense category; the owner can flip it before saving. */
  category: ReceiptCategory;
  /** Name or amount was hard to read; the UI shows a "perlu dicek" marker. Not stored. */
  uncertain?: boolean;
}

export interface ReceiptResult {
  merchant: string;
  date: string; // YYYY-MM-DD
  items: ReceiptItem[];
  /** Total written on the receipt (falls back to the item sum when unreadable). */
  total: number;
}

export type SummaryRange = "daily" | "weekly";

export interface SummaryBucket {
  label: string; // "Sen", "07:00", "Mg 48"
  start: string; // ISO
  revenue: number;
  belanjaModal: number;
  operasional: number; // includes konsumsi karyawan
  profit: number;
}

export interface Summary {
  range: SummaryRange;
  buckets: SummaryBucket[];
  totals: Omit<SummaryBucket, "label" | "start"> & {
    saleCount: number;
    staffMeals: number;
    paymentBreakdown?: { tunai: number; qris: number; other: number };
  };
}

export interface StoreProfileDTO {
  name: string;
  openingTime: string;
  closingTime: string;
  whatsappNumber: string;
  onboardingComplete: boolean;
  updatedAt: string;
}

/** A warung (store). "default" is the single store the PWA uses until multi-tenant lands. */
export interface Store {
  id: string;
  name: string;
  city: string;
  openingTime: string;
  closingTime: string;
  createdAt: string;
}
export type StoreInput = Omit<Store, "id" | "createdAt">;
export const DEFAULT_STORE_ID = "default";

export interface TransactionFilters {
  /** warung to read; omitted or "default" = the PWA's store */
  storeId?: string;
  from?: string;
  to?: string;
  type?: TxType;
  types?: TxType[];
  limit?: number;
}

export interface PetungApi {
  getMenu(options?: { includeArchived?: boolean }): Promise<MenuItem[]>;
  saveMenu(items: MenuItem[]): Promise<MenuItem[]>;
  /** Store profile shared across devices/hosts; null when never saved on the server. */
  getProfile(): Promise<StoreProfileDTO | null>;
  listStores(): Promise<Store[]>;
  createStore(input: StoreInput): Promise<Store>;
  updateStore(id: string, input: StoreInput): Promise<Store>;
  saveProfile(profile: Omit<StoreProfileDTO, "updatedAt">): Promise<StoreProfileDTO>;
  transcribe(audio: Blob, options?: { hint?: string; signal?: AbortSignal; observe?: (result: {
    raw: string; text: string; provider?: string; latencyMs: number; droppedSegments?: number; lowConfidence?: boolean;
  }) => void }): Promise<TranscribeResult>;
  parseOrder(text: string, context: "kasir" | "owner"): Promise<ParsedOrder>;
  summarizeOwnerBatch(input: { batchId: string; text: string; catalog: MenuItem[]; recentTransactions?: RecentContextTx[] }): Promise<OwnerBatchResult>;
  parseReceipt(image: Blob): Promise<ReceiptResult>;
  listTransactions(params?: TransactionFilters): Promise<Transaction[]>;
  saveVoiceBatch(input: VoiceSubmission): Promise<VoiceSaveResult>;
  createTransaction(tx: NewTransaction): Promise<Transaction>;
  updateTransaction(id: string, patch: Partial<NewTransaction>): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;
  getSummary(range: SummaryRange): Promise<Summary>;
}
