"use client";
import type { ReactNode } from "react";
import type { LineItem } from "@/lib/api";
import { Empty } from "@/components/Empty";
import { rupiah } from "@/lib/format";

/** Editable list of line items: +/- qty, remove. Optional price editing for belanja. */
export function OrderLines({
  items, onChange, editPrice = false, editName = false, tag,
}: { items: LineItem[]; onChange: (items: LineItem[]) => void; editPrice?: boolean; editName?: boolean; tag?: (i: number) => ReactNode }) {
  const set = (i: number, patch: Partial<LineItem>) =>
    onChange(items.map((it, k) => (k === i ? { ...it, ...patch } : it)).filter((it) => it.qty > 0));
  if (!items.length) return <Empty>Keranjang masih kosong. Sebut pesanan atau ketuk menu</Empty>;
  return (
    <div>
      {items.map((it, i) => editName || editPrice ? (
        <div className="line line-edit" key={(it.menuId ?? it.name) + i}>
          {editName ? (
            <input className="field" value={it.name} aria-label="Nama barang" onChange={(e) => set(i, { name: e.target.value })} />
          ) : (
            <div className="bold">{it.name}</div>
          )}
          <div className="bold sub">{rupiah(it.qty * it.price)}</div>
          <div className="row small muted" style={{ minWidth: 0 }}>
            @ Rp
            <input className="field num" inputMode="numeric" value={it.price} aria-label="Harga satuan" disabled={!editPrice}
              onChange={(e) => set(i, { price: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
            {it.unit && <span>/ {it.unit}</span>}
          </div>
          <div className="qty-ctl">
            <button type="button" className="icon-btn" aria-label={`Kurangi ${it.name}`} onClick={() => set(i, { qty: it.qty - 1 })}>−</button>
            <span>{it.qty}</span>
            <button type="button" className="icon-btn" aria-label={`Tambah ${it.name}`} onClick={() => set(i, { qty: it.qty + 1 })}>+</button>
          </div>
          {tag && <div className="line-tag">{tag(i)}</div>}
        </div>
      ) : (
        <div className="line" key={(it.menuId ?? it.name) + i}>
          <div>
            <div className="bold">{it.name}</div>
            <div className="small muted">@ {rupiah(it.price)}</div>
          </div>
          <div className="qty-ctl">
            <button type="button" className="icon-btn" aria-label={`Kurangi ${it.name}`} onClick={() => set(i, { qty: it.qty - 1 })}>−</button>
            <span>{it.qty}</span>
            <button type="button" className="icon-btn" aria-label={`Tambah ${it.name}`} onClick={() => set(i, { qty: it.qty + 1 })}>+</button>
          </div>
          <div className="bold" style={{ minWidth: 84, textAlign: "right" }}>{rupiah(it.qty * it.price)}</div>
        </div>
      ))}
    </div>
  );
}

export function mergeItems(base: LineItem[], add: LineItem[]): LineItem[] {
  const out = base.map((x) => ({ ...x }));
  for (const a of add) {
    const hit = out.find((x) => x.menuId && x.menuId === a.menuId);
    if (hit) Object.assign(hit, a, { qty: hit.qty + a.qty });
    else out.push({ ...a });
  }
  return out;
}
