import { rupiah } from "@/lib/format";

/* Donut of payment methods (Tunai vs QRIS, plus unrecorded). Pure SVG, no chart lib. */
const SLICES = [
  { key: "tunai", label: "Tunai", color: "var(--green)" },
  { key: "qris", label: "QRIS", color: "var(--ops)" },
  { key: "other", label: "Belum dicatat", color: "var(--modal)" },
] as const;

export function PaymentDonut({ payment, size = 150 }: { payment: { tunai: number; qris: number; other: number }; size?: number }) {
  const total = payment.tunai + payment.qris + payment.other;
  const r = 15.9155; // circumference = 100
  let offset = 25; // start at 12 o'clock
  const shown = SLICES.filter((s) => s.key !== "other" || payment.other > 0);
  return (
    <div className="donut">
      <svg viewBox="0 0 42 42" width={size} height={size} role="img" aria-label={shown.map((s) => `${s.label} ${total ? Math.round((payment[s.key] / total) * 100) : 0}%`).join(", ")}>
        <circle cx="21" cy="21" r={r} fill="none" stroke="#f0f0f3" strokeWidth="6" />
        {total > 0 && shown.map((s) => {
          const pct = (payment[s.key] / total) * 100;
          const el = <circle key={s.key} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="6" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={offset} />;
          offset -= pct;
          return el;
        })}
        <text x="21" y="20" textAnchor="middle" className="donut-big">{total ? `${Math.round((payment.qris / total) * 100)}%` : "0%"}</text>
        <text x="21" y="25.5" textAnchor="middle" className="donut-small">QRIS</text>
      </svg>
      <ul className="donut-legend">
        {shown.map((s) => (
          <li key={s.key}>
            <i style={{ background: s.color }} />
            <span>{s.label}</span>
            <b>{rupiah(payment[s.key])}</b>
            <small>{total ? Math.round((payment[s.key] / total) * 100) : 0}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
