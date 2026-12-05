const rp = new Intl.NumberFormat("id-ID");

export const rupiah = (n: number) => `Rp${rp.format(Math.round(n))}`;

export const shortRupiah = (n: number) => {
  const a = Math.abs(n);
  const s = n < 0 ? "-" : "";
  if (a >= 1_000_000) return `${s}${(a / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1).replace(".", ",")} jt`;
  if (a >= 1_000) return `${s}${Math.round(a / 1_000)} rb`;
  return `${s}${a}`;
};

export const jam = (iso: string) =>
  new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

export const tanggal = (iso: string) =>
  new Date(iso).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" });

export const sumItems = (items: { qty: number; price: number }[]) =>
  items.reduce((s, it) => s + it.qty * it.price, 0);
