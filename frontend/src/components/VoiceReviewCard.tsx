"use client";
import { HISTORY_REVIEW } from "@/lib/voice-batches";

import { useEffect, useState } from "react";
import { api, type LineItem, type MenuItem, type Transaction } from "@/lib/api";
import { rupiah, sumItems } from "@/lib/format";

function parseQty(raw: string) {
  const cleaned = raw.replace(",", ".").replace(/[^0-9.]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function VoiceReviewCard({ transaction, catalog, onSaved }: {
  transaction: Transaction;
  catalog: MenuItem[];
  onSaved: (transaction: Transaction) => void;
}) {
  const [items, setItems] = useState<LineItem[]>(transaction.items.map((item) => ({ ...item })));
  const [txType, setTxType] = useState<"sale" | "staff_meal">(transaction.type === "staff_meal" ? "staff_meal" : "sale");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setItems(transaction.items.map((item) => ({ ...item })));
    setTxType(transaction.type === "staff_meal" ? "staff_meal" : "sale");
  }, [transaction]);

  const replace = (index: number, menuId: string) => {
    const menu = catalog.find((item) => item.id === menuId);
    if (!menu) return;
    setItems((current) => current.map((item, itemIndex) => itemIndex === index
      ? { menuId: menu.id, name: menu.name, price: menu.price, qty: item.qty > 0 ? item.qty : 1 }
      : item));
  };

  const adjustQty = (index: number, delta: number) => {
    setItems((current) => current.map((line, itemIndex) => {
      if (itemIndex !== index) return line;
      const nextQty = Math.max(0.5, Math.round((line.qty + delta) * 100) / 100);
      return { ...line, qty: nextQty };
    }));
  };

  const save = async (status: "confirmed" | "discarded") => {
    if (status === "confirmed") {
      if (!items.length) {
        setError("Tambahkan minimal 1 item sebelum konfirmasi.");
        return;
      }
      const invalid = items.some((item) => {
        if (!Number.isFinite(item.qty) || item.qty <= 0) return true;
        if (item.menuId) return !catalog.some((menu) => menu.id === item.menuId);
        return !item.name.trim() || !Number.isInteger(item.price) || item.price < 0;
      });
      if (invalid) {
        setError("Periksa kembali nama, jumlah (> 0), dan harga item.");
        return;
      }
    }
    setSaving(true);
    setError("");
    try {
      const canonicalItems = items.map((item) => {
        if (item.menuId) {
          const menu = catalog.find((candidate) => candidate.id === item.menuId);
          return menu ? { menuId: menu.id, name: menu.name, price: menu.price, qty: item.qty } : item;
        }
        return { name: item.name.trim(), price: Math.round(item.price), qty: item.qty };
      });
      const usesCatalog = canonicalItems.some((item) => Boolean(item.menuId));
      const next = await api.updateTransaction(transaction.id, {
        type: txType,
        items: status === "discarded" ? transaction.items : canonicalItems,
        reviewStatus: status,
        unmatched: status === "confirmed" ? [] : transaction.unmatched,
        note: txType === "staff_meal" ? "Konsumsi karyawan" : (transaction.note === "Konsumsi karyawan" ? "" : transaction.note),
        ...(status === "confirmed" && usesCatalog && catalog.length ? { catalog } : {}),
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
      <div className="seg" role="radiogroup" aria-label="Jenis transaksi">
        <button type="button" role="radio" aria-checked={txType === "sale"} className={txType === "sale" ? "on" : ""} onClick={() => setTxType("sale")}>Penjualan</button>
        <button type="button" role="radio" aria-checked={txType === "staff_meal"} className={txType === "staff_meal" ? "on" : ""} onClick={() => setTxType("staff_meal")}>Karyawan</button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {items.map((item, index) => (
          item.menuId !== undefined ? (
            <div className="review-line" key={`${transaction.id}-${index}`}>
              <label className="sr-only" htmlFor={`review-item-${transaction.id}-${index}`}>Menu</label>
              <select id={`review-item-${transaction.id}-${index}`} className="field" value={item.menuId || ""} onChange={(event) => replace(index, event.target.value)}>
                <option value="">Pilih menu</option>
                {item.menuId && !catalog.some((menu) => menu.id === item.menuId) && (
                  <option value={item.menuId}>{item.name} ({rupiah(item.price)})</option>
                )}
                {catalog.map((menu) => <option value={menu.id} key={menu.id}>{menu.name} ({rupiah(menu.price)})</option>)}
              </select>
              <div className="qty-ctl" style={{ gap: 4 }}>
                <button className="icon-btn compact-icon" type="button" aria-label={`Kurangi ${item.name}`} onClick={() => adjustQty(index, -1)}>−</button>
                <label className="sr-only" htmlFor={`review-qty-${transaction.id}-${index}`}>Jumlah</label>
                <input
                  id={`review-qty-${transaction.id}-${index}`} className="field qty-field" type="text" inputMode="decimal"
                  value={String(item.qty)} onChange={(event) => {
                    const qty = parseQty(event.target.value);
                    setItems((current) => current.map((line, itemIndex) => itemIndex === index ? { ...line, qty } : line));
                  }}
                />
                <button className="icon-btn compact-icon" type="button" aria-label={`Tambah ${item.name}`} onClick={() => adjustQty(index, 1)}>+</button>
              </div>
              <button className="icon-btn" type="button" aria-label={`Hapus ${item.name}`} onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 6, padding: "8px 0", borderTop: "1px dashed var(--line)" }} key={`${transaction.id}-custom-${index}`}>
              <div className="row" style={{ gap: 6 }}>
                <input className="field" placeholder="Nama item bebas" aria-label="Nama item bebas" value={item.name}
                  onChange={(event) => setItems((current) => current.map((line, itemIndex) => itemIndex === index ? { ...line, name: event.target.value } : line))} />
                <button className="icon-btn" type="button" aria-label={`Hapus ${item.name || "item"}`} onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <input className="field" type="text" inputMode="numeric" placeholder="Harga (Rp)" aria-label="Harga item bebas" value={item.price ? String(item.price) : ""}
                  onChange={(event) => {
                    const price = Number(event.target.value.replace(/\D/g, "")) || 0;
                    setItems((current) => current.map((line, itemIndex) => itemIndex === index ? { ...line, price } : line));
                  }} />
                <input className="field qty-field" style={{ width: 72, flex: "none" }} type="text" inputMode="decimal" aria-label="Jumlah item bebas" value={String(item.qty)}
                  onChange={(event) => {
                    const qty = parseQty(event.target.value);
                    setItems((current) => current.map((line, itemIndex) => itemIndex === index ? { ...line, qty } : line));
                  }} />
              </div>
            </div>
          )
        ))}
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ghost compact-btn" type="button" disabled={!catalog.length} onClick={() => {
            const menu = catalog[0];
            setItems((current) => [...current, { menuId: menu.id, name: menu.name, price: menu.price, qty: 1 }]);
          }}>+ Pilih menu</button>
          <button className="btn btn-ghost compact-btn" type="button" onClick={() => {
              const guess = transaction.unmatched?.find(word => word !== HISTORY_REVIEW) ?? "";
            setItems((current) => [...current, { name: guess, price: 0, qty: 1 }]);
          }}>+ Item bebas</button>
        </div>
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
