"use client";

import { useEffect, useState } from "react";
import { api, type LineItem, type MenuItem, type Transaction } from "@/lib/api";
import { rupiah, sumItems } from "@/lib/format";

export function VoiceReviewCard({ transaction, catalog, onSaved }: {
  transaction: Transaction;
  catalog: MenuItem[];
  onSaved: (transaction: Transaction) => void;
}) {
  const [items, setItems] = useState<LineItem[]>(transaction.items.map((item) => ({ ...item })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => setItems(transaction.items.map((item) => ({ ...item }))), [transaction]);

  const replace = (index: number, menuId: string) => {
    const menu = catalog.find((item) => item.id === menuId);
    if (!menu) return;
    setItems((current) => current.map((item, itemIndex) => itemIndex === index
      ? { menuId: menu.id, name: menu.name, price: menu.price, qty: item.qty }
      : item));
  };

  const save = async (status: "confirmed" | "discarded") => {
    if (status === "confirmed" && (!items.length || items.some((item) => !item.menuId || !catalog.some((menu) => menu.id === item.menuId) || !Number.isInteger(item.qty) || item.qty <= 0))) {
      setError("Pilih menu aktif dan isi jumlah minimal 1.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const canonicalItems = items.map((item) => {
        const menu = catalog.find((candidate) => candidate.id === item.menuId);
        return menu ? { menuId: menu.id, name: menu.name, price: menu.price, qty: item.qty } : item;
      });
      const next = await api.updateTransaction(transaction.id, {
        items: status === "discarded" ? transaction.items : canonicalItems,
        reviewStatus: status,
        unmatched: status === "confirmed" ? [] : transaction.unmatched,
        catalog: status === "confirmed" ? catalog : transaction.catalog,
      });
      onSaved(next);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="review-card stack">
      <div>
        <div className="row between">
          <span className="tag tag-review">Perlu dicek</span>
          <time className="small muted" dateTime={transaction.at}>{new Date(transaction.at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</time>
        </div>
        <p className="review-transcript">“{transaction.transcript || "Tanpa transkrip"}”</p>
        {transaction.unmatched && transaction.unmatched.length > 0 && <p className="small warning-text">Belum cocok: {transaction.unmatched.join(", ")}</p>}
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {items.map((item, index) => (
          <div className="review-line" key={`${transaction.id}-${index}`}>
            <label className="sr-only" htmlFor={`review-item-${transaction.id}-${index}`}>Menu</label>
            <select id={`review-item-${transaction.id}-${index}`} className="field" value={item.menuId || ""} onChange={(event) => replace(index, event.target.value)}>
              <option value="">Pilih menu</option>
              {catalog.map((menu) => <option value={menu.id} key={menu.id}>{menu.name}</option>)}
            </select>
            <label className="sr-only" htmlFor={`review-qty-${transaction.id}-${index}`}>Jumlah</label>
            <input
              id={`review-qty-${transaction.id}-${index}`} className="field qty-field" type="text" inputMode="numeric" pattern="[0-9]*"
              value={String(item.qty)} onChange={(event) => {
                const qty = Number(event.target.value.replace(/\D/g, ""));
                setItems((current) => current.map((line, itemIndex) => itemIndex === index ? { ...line, qty } : line));
              }}
            />
            <button className="icon-btn" type="button" aria-label={`Hapus ${item.name}`} onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
          </div>
        ))}
        <button className="btn btn-ghost compact-btn" type="button" disabled={!catalog.length} onClick={() => {
          const menu = catalog[0];
          setItems((current) => [...current, { menuId: menu.id, name: menu.name, price: menu.price, qty: 1 }]);
        }}>+ Pilih menu</button>
      </div>
      {items.length > 0 && <div className="row between small"><span className="muted">Nilai setelah dikonfirmasi</span><strong>{rupiah(sumItems(items))}</strong></div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="review-actions">
        <button className="btn btn-primary" type="button" disabled={saving} onClick={() => save("confirmed")}>{saving ? "Menyimpan…" : "Konfirmasi"}</button>
        <button className="btn btn-ghost" type="button" disabled={saving} onClick={() => save("discarded")}>Buang</button>
      </div>
    </article>
  );
}
