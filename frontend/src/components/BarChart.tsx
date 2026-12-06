import type { SummaryBucket } from "@/lib/api";
import { shortRupiah } from "@/lib/format";

export const SERIES = [
  { key: "revenue", label: "Pendapatan", color: "#f04556" },
  { key: "belanjaModal", label: "Belanja modal", color: "var(--modal)" },
  { key: "operasional", label: "Operasional", color: "var(--ops)" },
  { key: "profit", label: "Laba", color: "#2f7d4f" },
] as const;

/** Hand-rolled grouped bar chart (no chart library). */
export function BarChart({ data }: { data: SummaryBucket[] }) {
  const W = 640, H = 260, padL = 48, padB = 28, padT = 12;
  const vals = data.flatMap((d) => SERIES.map((s) => d[s.key]));
  const max = Math.max(1, ...vals);
  const min = Math.min(0, ...vals);
  const range = max - min;
  const y = (v: number) => padT + ((max - v) / range) * (H - padT - padB);
  const groupW = (W - padL) / data.length;
  const barW = Math.min(18, (groupW - 12) / SERIES.length);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + t * range);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Grafik pendapatan, belanja modal, operasional, dan laba">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#ececee" />
          <text x={padL - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill="#6b6b70">{shortRupiah(t)}</text>
        </g>
      ))}
      {data.map((d, gi) => {
        const gx = padL + gi * groupW + (groupW - barW * SERIES.length) / 2;
        return (
          <g key={d.start}>
            {SERIES.map((s, si) => {
              const v = d[s.key];
              const top = y(Math.max(v, 0)), bottom = y(Math.min(v, 0));
              return (
                <rect key={s.key} x={gx + si * barW} y={top} width={barW - 2} height={Math.max(1, bottom - top)} rx="2" style={{ fill: s.color }}>
                  <title>{`${d.label} · ${s.label}: Rp${v.toLocaleString("id-ID")}`}</title>
                </rect>
              );
            })}
            <text x={padL + gi * groupW + groupW / 2} y={H - 8} fontSize="12" textAnchor="middle" fill="#6b6b70">{d.label}</text>
          </g>
        );
      })}
      <line x1={padL} x2={W} y1={y(0)} y2={y(0)} stroke="#d4d4d8" />
    </svg>
  );
}
