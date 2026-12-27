/* Small presentational helpers for the admin pages (server components). */
export const fmt = (v: number) => v.toLocaleString("id-ID");
export const rp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
export const pct = (v: number | null, digits = 0) => (v == null ? "–" : `${(v * 100).toFixed(digits)}%`);
const DATE_FMT = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
const DATE_TIME_FMT = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const MONTH_FMT = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", month: "short", year: "numeric" });
/** 29 Nov 2026 (WIB). */
export const formatDate = (iso: string) => (iso ? DATE_FMT.format(new Date(iso)) : "–");
/** 28 Des 2026, 00.49 (WIB, tanpa label zona). */
export const formatDateTime = (iso: string) => (iso ? DATE_TIME_FMT.format(new Date(iso)) : "–");
/** "2026-11-29" -> "29 Nov 2026". */
export const formatDayKey = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(key) ? DATE_FMT.format(new Date(`${key}T00:00:00+07:00`)) : key);
/** "2026-12" -> "Des 2026". */
export const formatMonthKey = (key: string) => (/^\d{4}-\d{2}$/.test(key) ? MONTH_FMT.format(new Date(`${key}-01T00:00:00+07:00`)) : key);
export const dt = formatDateTime;
export const dtLong = (iso: string) => (iso ? `${DATE_TIME_FMT.format(new Date(iso))} WIB` : "–");
export const ago = (iso: string, now = Date.now()) => {
  if (!iso) return "–";
  const d = (now - Date.parse(iso)) / 86_400_000;
  if (d < 1 / 24) return "baru saja";
  if (d < 1) return `${Math.round(d * 24)} jam lalu`;
  return `${Math.round(d)} hari lalu`;
};

export function Kpi({ label, value, cur, prev, hint }: { label: string; value: string; cur?: number; prev?: number; hint?: string }) {
  let delta = null;
  if (cur != null && prev != null) {
    const change = prev ? (cur - prev) / prev : cur ? 1 : 0;
    delta = <div className={`delta ${change > 0.005 ? "up" : change < -0.005 ? "down" : "flat"}`}>{change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(0)}% vs 30 hari sebelumnya</div>;
  }
  return (
    <div className="adm-card kpi">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {delta}
      {hint && <div className="small muted">{hint}</div>}
    </div>
  );
}

const COLORS = ["#58a6ff", "#f04556", "#3fb950", "#d29922"];

/** Grouped daily bars. series: [{label, values}] over labels. */
export function Bars({ labels, series, height = 150 }: { labels: string[]; series: { label: string; values: number[] }[]; height?: number }) {
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const w = 1000, gap = 2, slot = w / Math.max(1, labels.length), bw = Math.max(1, (slot - gap * 2) / series.length);
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${height + 18}`} width="100%" role="img" aria-label={series.map((s) => s.label).join(", ")}>
        <line x1="0" x2={w} y1={height} y2={height} stroke="#2a3441" />
        {labels.map((label, i) => (
          <g key={label}>
            {series.map((s, k) => {
              const h = (s.values[i] / max) * (height - 6);
              return <rect key={s.label} x={i * slot + gap + k * bw} y={height - h} width={bw - 1} height={h} rx="1.5" fill={COLORS[k]}><title>{`${label} · ${s.label}: ${s.values[i]}`}</title></rect>;
            })}
            {(i % Math.ceil(labels.length / 10) === 0) && <text x={i * slot + slot / 2} y={height + 14} fontSize="11" fill="#8b98a7" textAnchor="middle">{label.slice(5)}</text>}
          </g>
        ))}
        <text x="2" y="11" fontSize="11" fill="#8b98a7">{fmt(max)}</text>
      </svg>
      <div className="legend">{series.map((s, k) => <span key={s.label}><i style={{ background: COLORS[k] }} />{s.label}</span>)}</div>
    </div>
  );
}

export function Meter({ value, max }: { value: number; max: number }) {
  return <div className="bar"><i style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} /></div>;
}

export function Breakdown({ title, rows }: { title: string; rows: { key: string; visitors: number; visits: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.visitors));
  return (
    <div className="adm-card">
      <h2>{title}</h2>
      <table>
        <thead><tr><th>{title}</th><th className="n">Pengunjung</th><th className="n">Kunjungan</th><th style={{ width: "30%" }} /></tr></thead>
        <tbody>{rows.length ? rows.map((r) => <tr key={r.key}><td>{r.key}</td><td className="n">{fmt(r.visitors)}</td><td className="n">{fmt(r.visits)}</td><td><Meter value={r.visitors} max={max} /></td></tr>) : <tr><td colSpan={4} className="muted">Belum ada data.</td></tr>}</tbody>
      </table>
    </div>
  );
}

/** City select for GET filter forms (server-rendered, no JS needed). */
export function CitySelect({ cities, value, name = "city" }: { cities: { city: string; province: string; stores: number }[]; value?: string; name?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""} aria-label="Kota">
      <option value="">Semua kota</option>
      {cities.map((c) => <option key={c.city} value={c.city}>{c.city}{c.province ? ` · ${c.province}` : ""} ({c.stores})</option>)}
    </select>
  );
}

/** Tiny inline trend line. */
export function Spark({ values, width = 90, height = 22 }: { values: number[]; width?: number; height?: number }) {
  const max = Math.max(1, ...values);
  const step = width / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(" ");
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true"><polyline points={pts} fill="none" stroke="#58a6ff" strokeWidth="1.5" /></svg>;
}

export function Trend({ value }: { value: number | null }) {
  if (value == null) return <span className="flat small">baru</span>;
  const cls = value > 0.005 ? "up" : value < -0.005 ? "down" : "flat";
  return <span className={`${cls} small`}>{value >= 0 ? "▲" : "▼"} {Math.abs(value * 100).toFixed(0)}%</span>;
}

/** Source and freshness line shown under every admin page title. */
export function DataNote({ source, updatedAt, demoStores }: { source: string; updatedAt: string; demoStores?: number }) {
  return (
    <p className="data-note" role="note">
      Dari {source}. Diperbarui {formatDateTime(updatedAt)}.{typeof demoStores === "number" ? ` ${demoStores} toko demo tidak dihitung.` : ""}
    </p>
  );
}
