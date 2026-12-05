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

/** Shown next to receipt lines the reader could not read with confidence. */
export const UNCERTAIN_LABEL = "perlu dicek";
export const ADJUSTMENT_NAME = "Selisih total struk";

export interface ReceiptLine {
  name: string;
  qty: number;
  unit?: string;
  /** Amount printed for the whole line (qty × unit price). Negative for discounts. */
  lineTotal: number;
  category: ReceiptCategory;
  uncertain?: boolean;
}

/**
 * Turn read receipt lines into savable items whose sum equals the total written on the receipt.
 * Discounts (negative lines) are folded into the line above them (or the largest line).
 * A positive gap to the written total becomes a flagged operasional adjustment line;
 * a negative gap cannot be expressed as an item, so the written total is still returned and the UI warns.
 */
export function reconcileReceipt(lines: ReceiptLine[], writtenTotal: number): { items: ReceiptItem[]; total: number } {
  const rows: ReceiptLine[] = [];
  for (const line of lines) {
    if (line.lineTotal >= 0) { rows.push({ ...line }); continue; }
    const target = rows.length && rows[rows.length - 1].lineTotal >= -line.lineTotal
      ? rows[rows.length - 1]
      : rows.reduce<ReceiptLine | undefined>((a, b) => (!a || b.lineTotal > a.lineTotal ? b : a), undefined);
    if (target) target.lineTotal = Math.max(0, target.lineTotal + line.lineTotal);
  }
  const items: ReceiptItem[] = rows.map((r) => {
    const unitPrice = r.lineTotal / r.qty;
    const exact = Number.isInteger(unitPrice);
    return {
      name: exact || r.qty === 1 ? r.name : `${r.name} (${r.qty}${r.unit ? ` ${r.unit}` : "x"})`,
      qty: exact ? r.qty : 1,
      ...(exact && r.unit ? { unit: r.unit } : {}),
      price: exact ? unitPrice : r.lineTotal,
      category: r.category,
      ...(r.uncertain ? { uncertain: true } : {}),
    };
  });
  const sum = items.reduce((t, i) => t + i.qty * i.price, 0);
  if (!(writtenTotal > 0)) return { items, total: sum };
  if (writtenTotal > sum && items.length) {
    items.push({ name: ADJUSTMENT_NAME, qty: 1, price: writtenTotal - sum, category: "operasional", uncertain: true });
  }
  return { items, total: writtenTotal };
}

export const categoryLabel = (c: ReceiptCategory) => (c === "belanja_modal" ? "Bahan" : "Operasional");

/** Group receipt lines into plain transaction items per category (empty groups omitted). */
export function splitReceipt(items: ReceiptItem[]): { type: ReceiptCategory; items: LineItem[] }[] {
  return RECEIPT_CATEGORIES.map((type) => ({
    type,
    items: items.filter((i) => i.category === type).map(({ category: _c, uncertain: _u, ...rest }) => rest),
  })).filter((g) => g.items.length);
}
