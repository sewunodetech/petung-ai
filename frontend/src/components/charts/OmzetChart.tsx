"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { rupiah, shortRupiah } from "@/lib/format";

export interface OmzetPoint {
  key: string;
  /** short x-axis label, e.g. "Sen" or "12 Nov" */
  label: string;
  /** full date for the tooltip, e.g. "Senin, 12 November 2026" */
  title: string;
  value: number;
  /** highlighted part of the bar (e.g. QRIS) */
  seg?: number;
  /** extra tooltip line, e.g. "34 nota" */
  note?: string;
}

const MIN_COL = 20; // px per bar slot before the plot starts scrolling
const VALUE_W = 50; // px a value label needs above every bar

/** Round the axis top to 1/2/2.5/5 × 10^k so ticks read as 500 rb, 1 jt, 1,5 jt. */
function niceTop(max: number) {
  if (max <= 0) return 1000;
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  return Math.ceil(max / step) * step;
}

export function OmzetChart({ data, selected, onSelect, segLabel = "QRIS", height = 260, ariaLabel = "Grafik omzet" }: {
  data: OmzetPoint[]; selected?: number | null; onSelect?: (i: number) => void; segLabel?: string; height?: number; ariaLabel?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [own, setOwn] = useState<number | null>(null);
  const sel = selected !== undefined ? selected : own;

  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const n = Math.max(1, data.length);
  const colW = w ? Math.max(MIN_COL, w / n) : MIN_COL;
  const plotW = colW * n;
  const max = Math.max(0, ...data.map((d) => d.value));
  const top = niceTop(max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  // an x label needs ~7px per character plus breathing room so neighbours never touch
  const labelW = Math.max(...data.map((d) => d.label.length), 1) * 7 + 12;
  const every = Math.max(1, Math.ceil(labelW / colW));
  const allValues = colW >= VALUE_W;
  const maxIdx = data.reduce((m, d, i) => (d.value > (data[m]?.value ?? -1) ? i : m), 0);
  const active = hover ?? sel ?? null;
  const plotH = height - 26; // x labels below

  // keep the selected bar in view when the plot scrolls
  useEffect(() => {
    const el = wrap.current; if (!el || sel == null || plotW <= el.clientWidth) return;
    const x = sel * colW;
    if (x < el.scrollLeft || x + colW > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
  }, [sel, colW, plotW]);
  // long ranges start at the most recent end
  useEffect(() => { const el = wrap.current; if (el && plotW > el.clientWidth) el.scrollLeft = plotW; }, [plotW, data.length]);

  const pick = (i: number) => { if (onSelect) onSelect(i); else setOwn(i === own ? null : i); };

  return (
    <div className="oc" role="group" aria-label={ariaLabel} style={{ height }}>
      <div className="oc-y" style={{ height: plotH }} aria-hidden>
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{t ? shortRupiah(t) : "0"}</span>)}
      </div>
      <div className="oc-scroll" ref={wrap} onMouseLeave={() => setHover(null)}>
        <div className="oc-plot" style={{ width: w ? plotW : "100%", height: plotH }}>
          {ticks.map((t) => <i key={t} className="oc-grid" style={{ bottom: `${(t / top) * 100}%` }} />)}
          {data.map((d, i) => {
            const h = (d.value / top) * 100;
            const on = i === active;
            const showVal = d.value > 0 && (allValues || i === maxIdx || i === sel);
            const showLabel = i % every === (n - 1) % every; // anchor on the latest bar
            return (
              <button key={d.key} type="button" className={`oc-col${on ? " on" : ""}${i === sel ? " sel" : ""}`} style={{ left: i * colW, width: colW, paddingInline: Math.max(3, Math.round(colW * 0.16)) }}
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => pick(i)}
                aria-pressed={i === sel} aria-label={`${d.title}: ${rupiah(d.value)}${d.note ? `, ${d.note}` : ""}`}>
                <span className="oc-bar" style={{ height: `${h}%` }}>
                  {d.seg != null && d.value > 0 && <span className="oc-seg" style={{ height: `${(d.seg / d.value) * 100}%` }} />}
                  {showVal && <span className="oc-val">{shortRupiah(d.value)}</span>}
                </span>
                <small className={`oc-x${showLabel ? "" : " hide"}${colW >= labelW ? "" : i === n - 1 ? " end" : i === 0 ? " start" : ""}`}>{d.label}</small>
              </button>
            );
          })}
          {active != null && data[active] && (
            <div className={`oc-tip${active * colW + colW / 2 > plotW - 90 ? " left" : active * colW < 90 ? " right" : ""}${data[active].value / top > 0.55 ? " below" : ""}`}
              style={{ left: active * colW + colW / 2, ...(data[active].value / top > 0.55
                ? { top: `calc(${100 - (data[active].value / top) * 100}% + 26px)` } // tall bar: sit inside the plot, under the value label
                : { bottom: `${(data[active].value / top) * 100}%` }) }} role="status">
              <b>{data[active].title}</b>
              <span><i className="dot a" />{rupiah(data[active].value)}</span>
              {data[active].seg != null && <span><i className="dot b" />{segLabel} {rupiah(data[active].seg!)}</span>}
              {data[active].note && <span>{data[active].note}</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
