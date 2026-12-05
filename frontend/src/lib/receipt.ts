import type { LineItem, ReceiptCategory, ReceiptItem } from "./api/types";

export const RECEIPT_CATEGORIES: ReceiptCategory[] = ["belanja_modal", "operasional"];

const OPS = /\b(gas|elpiji|lpg|listrik|token|pln|air\s*pdam|pdam|plastik|kresek|sabun|deterjen|detergen|sunlight|pel|sapu|tisu|tissue|kertas|nasi\s*box|styrofoam|sedotan|sendok\s*plastik|kemasan|karet|korek|pulsa|internet|wifi|bensin|solar|ongkir|sewa|lap|spons|cuci|gaji)\b/i;

/** Safe default category for a receipt line: food ingredients are belanja modal, consumables/utilities are operasional. */
export function guessReceiptCategory(name: string): ReceiptCategory {
  return OPS.test(name) ? "operasional" : "belanja_modal";
}

export function receiptCategory(value: unknown, name: string): ReceiptCategory {
  return RECEIPT_CATEGORIES.includes(value as ReceiptCategory) ? (value as ReceiptCategory) : guessReceiptCategory(name);
}

export const categoryLabel = (c: ReceiptCategory) => (c === "belanja_modal" ? "Bahan" : "Operasional");

/** Group receipt lines into plain transaction items per category (empty groups omitted). */
export function splitReceipt(items: ReceiptItem[]): { type: ReceiptCategory; items: LineItem[] }[] {
  return RECEIPT_CATEGORIES.map((type) => ({
    type,
    items: items.filter((i) => i.category === type).map(({ category: _c, ...rest }) => rest),
  })).filter((g) => g.items.length);
}
