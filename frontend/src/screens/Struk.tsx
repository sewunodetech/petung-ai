"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type ReceiptItem, type ReceiptResult, type Transaction } from "@/lib/api";
import { receiptTimestamp, todayWIB } from "@/lib/date";
import { compressImage } from "@/lib/image";
import { rupiah, sumItems } from "@/lib/format";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { categoryLabel, splitReceipt, UNCERTAIN_LABEL } from "@/lib/receipt";

export default function Struk() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [res, setRes] = useState<ReceiptResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState<Transaction[]>([]);
  const toast = useToast();

  const loadRecent = async () => {
    try {
      setRecent(await api.listTransactions({ types: ["belanja_modal", "operasional"], limit: 6 }));
    } catch (e) {
      toast.show((e as Error).message);
    }
  };
  useEffect(() => { loadRecent(); }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const onFile = async (f: Blob | undefined) => {
    if (!f) return;
    setRes(null);
    setReading(true);
    try {
      const small = await compressImage(f);
      setPreview(URL.createObjectURL(small));
      const result = await api.parseReceipt(small);
      setRes({ ...result, date: result.date || todayWIB() });
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    if (!res) return;
    setSaving(true);
    try {
      const at = receiptTimestamp(res.date);
      const groups = splitReceipt(res.items);
      for (const g of groups) {
        await api.createTransaction({ type: g.type, at, items: g.items, source: "receipt", note: res.merchant });
      }
      toast.show(`Struk kebaca: ${groups.map((g) => `${g.items.length} ${g.type === "belanja_modal" ? "belanja modal" : "operasional"}`).join(", ")}`);
      setRes(null); setPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      loadRecent();
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="split">
      <div className="stack">
        <input ref={fileRef} type="file" accept="image/*" capture="environment" disabled={reading || saving} hidden onChange={(e) => onFile(e.target.files?.[0])} />
        {!preview ? (
          <div className="dropzone">
            <svg width="120" height="96" viewBox="0 0 120 96" fill="none" aria-hidden>
              <path d="M30 10h44v70l-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4z" fill="#fff" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round" />
              <path d="M38 24h28M38 34h20M38 44h24M38 56h28" stroke="var(--muted)" strokeWidth="2.5" strokeLinecap="round" />
              <rect x="62" y="40" width="48" height="36" rx="10" fill="var(--brand)" />
              <path d="M76 40l4-6h12l4 6" fill="var(--brand)" />
              <circle cx="86" cy="58" r="10" fill="#fff" /><circle cx="86" cy="58" r="5" fill="var(--brand)" />
            </svg>
            <div className="drop-title">Foto struk belanjanya</div>
            <div className="small muted">Nota pasar, toko sembako, atau tulisan tangan. Petung yang baca barang dan harganya.</div>
            <div className="row" style={{ width: "100%" }}>
              <button className="btn btn-primary" style={{ flex: 2 }} disabled={reading || saving} onClick={() => fileRef.current?.click()}><Icon name="camera" /> Ambil foto</button>
              <button className="btn btn-ghost" style={{ flex: 1, background: "#fff" }} disabled={reading || saving} onClick={() => onFile(new Blob(["demo"], { type: "image/png" }))}>Contoh</button>
            </div>
          </div>
        ) : (
          <div className="card stack">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Foto struk" className="preview" />
            <button className="btn btn-ghost" disabled={reading || saving} onClick={() => fileRef.current?.click()}>Foto ulang</button>
          </div>
        )}
        {reading && <div className="card row"><span className="spinner" /> Membaca struk…</div>}

        {res && (
          <fieldset className="receipt stack" aria-label="Hasil baca struk" disabled={saving} style={{ margin: 0, minWidth: 0 }}>
            <div>
              <div className="small muted bold"><Icon name="receipt" size={14} /> STRUK KEBACA</div>
              <div className="bold" style={{ fontSize: 18 }}>{res.merchant}</div>
              <label className="stack small" style={{ marginTop: 8, gap: 4 }}>
                Tanggal struk
                <input className="field" type="date" required value={res.date} disabled={saving}
                  onChange={(e) => setRes({ ...res, date: e.target.value })} />
              </label>
            </div>
            <div className="small muted">Periksa dulu, nama dan harga bisa diubah. Ketuk label untuk ganti Bahan/Operasional.</div>
            <OrderLines items={res.items} editName editPrice
              onChange={(items) => setRes({ ...res, items: (items as ReceiptItem[]).map((it) => {
                const old = res.items.find((o) => o === it || (o.name === it.name && o.price === it.price));
                return old ? it : { ...it, uncertain: false };
              }) })}
              tag={(i) => {
                const c = res.items[i].category;
                return (<>
                  <button type="button" className={`tag tag-btn ${c === "belanja_modal" ? "tag-modal" : "tag-ops"}`}
                    aria-label={`Kategori ${res.items[i].name}: ${categoryLabel(c)}, ketuk untuk ganti`}
                    onClick={() => setRes({ ...res, items: res.items.map((it, k) => k === i ? { ...it, category: c === "belanja_modal" ? "operasional" : "belanja_modal" } : it) })}>
                    {categoryLabel(c)} ⇄
                  </button>
                  {res.items[i].uncertain && <span className="tag tag-check" title="Tulisan kurang jelas, cocokkan dengan foto">{UNCERTAIN_LABEL}</span>}
                </>);
              }} />
            {(["belanja_modal", "operasional"] as const).map((c) => (
              <div key={c} className="row between small">
                <span><span className={`tag ${c === "belanja_modal" ? "tag-modal" : "tag-ops"}`}>{categoryLabel(c)}</span> subtotal</span>
                <span className="bold">{rupiah(sumItems(res.items.filter((it) => it.category === c)))}</span>
              </div>
            ))}
            <div className="row between receipt-total"><span className="bold">Total struk</span><span className="total">{rupiah(res.total)}</span></div>
            {sumItems(res.items) !== res.total && (
              <div className="small receipt-warn" role="status">
                Jumlah barang {rupiah(sumItems(res.items))} beda dengan total di struk. Cek lagi barang/harga sebelum simpan.
              </div>
            )}
            <button className="btn btn-primary btn-block" disabled={saving || !res.items.length || !res.date} onClick={save}>{saving ? "Menyimpan…" : "Simpan pengeluaran"}</button>
          </fieldset>
        )}
      </div>

      <aside className="card">
        <div className="section-title">Pengeluaran terakhir</div>
        {recent.length === 0 && <Empty>Belum ada struk. Foto struk belanja, biar kami yang catat</Empty>}
        {recent.map((t) => (
          <div key={t.id} className="line" style={{ gridTemplateColumns: "1fr auto" }}>
            <div>
              <div className="row" style={{ gap: 6 }}>
                <span className={`tag ${t.type === "belanja_modal" ? "tag-modal" : "tag-ops"}`}>{t.type === "belanja_modal" ? "Bahan" : "Operasional"}</span>
                <span className="small muted">{new Date(t.at).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" })}</span>
              </div>
              <div className="small" style={{ marginTop: 4 }}>{t.note ?? t.items.map((i) => i.name).join(", ")}</div>
            </div>
            <div className="bold">{rupiah(t.total)}</div>
          </div>
        ))}
      </aside>
      {toast.node}
    </div>
  );
}
