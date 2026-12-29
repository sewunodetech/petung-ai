export const FIRST_PAYMENT_PROMO = {
  enabled: true,
  code: "first10",
  quota: 10,
  discountPercent: 50,
} as const;

export interface PaymentPromoState {
  active: boolean;
  eligible: boolean;
  quota: number;
  used: number;
  remaining: number;
  discountPercent: number;
  regularPrice: number;
  discountedPrice: number;
  price: number;
  label: string;
  note: string;
}

export interface PaymentPromoPublic {
  active: boolean;
  regularPrice: number;
  discountedPrice: number;
  price: number;
  label: string;
  note: string;
}

export function toPublicPaymentPromo(state: PaymentPromoState): PaymentPromoPublic {
  return {
    active: state.active,
    regularPrice: state.regularPrice,
    discountedPrice: state.discountedPrice,
    price: state.price,
    label: state.label,
    note: state.note,
  };
}

export function promoRupiah(value: number): string {
  return `Rp${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

export function promoLabel(): string {
  return `Diskon ${FIRST_PAYMENT_PROMO.discountPercent}% untuk ${FIRST_PAYMENT_PROMO.quota} bisnis tercepat`;
}

export function promoDiscountedPrice(basePrice: number): number {
  const percent = Math.min(100, Math.max(0, FIRST_PAYMENT_PROMO.discountPercent));
  return Math.max(0, Math.round(basePrice * (100 - percent) / 100));
}

export function promoNote(basePrice: number): string {
  return `Bulan pertama. Selanjutnya ${promoRupiah(basePrice)} per bulan.`;
}

export function buildPaymentPromoState(input: { basePrice: number; used: number; eligible: boolean }): PaymentPromoState {
  const quota = Math.max(0, Math.floor(FIRST_PAYMENT_PROMO.quota));
  const used = Math.max(0, Math.floor(input.used));
  const remaining = Math.max(0, quota - used);
  const regularPrice = Math.max(0, Math.round(input.basePrice));
  const discountedPrice = promoDiscountedPrice(regularPrice);
  const active = Boolean(FIRST_PAYMENT_PROMO.enabled) && input.eligible && remaining > 0;
  return {
    active,
    eligible: input.eligible,
    quota,
    used,
    remaining,
    discountPercent: FIRST_PAYMENT_PROMO.discountPercent,
    regularPrice,
    discountedPrice,
    price: active ? discountedPrice : regularPrice,
    label: promoLabel(),
    note: promoNote(regularPrice),
  };
}
