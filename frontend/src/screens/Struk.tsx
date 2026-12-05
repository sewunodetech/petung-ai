"use client";
import { useEffect, useRef, useState } from "react";
import { Empty } from "@/components/Empty";
import { api, type ReceiptResult, type Transaction } from "@/lib/api";
import { compressImage } from "@/lib/image";
import { rupiah, sumItems, tanggal } from "@/lib/format";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";

type Kind = "belanja_modal" | "operasional";

export default function Struk() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [res, setRes] = useState<ReceiptResult | null>(null);
  const [kind, setKind] = useState<Kind>("belanja_modal");
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState<Transaction[]>([]);
  const toast = useToast();

  const loadRecent = async () => {
    const all = await api.listTransactions();
    setRecent(all.filter((t) => t.type === "belanja_modal" || t.type === "operasional").slice(0, 6));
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
      setRes(await api.parseReceipt(small));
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
      await api.createTransaction({
        type: kind, at: new Date().toISOString(), items: res.items, source: "receipt", note: res.merchant,
      });
      toast.show(`Struk kebaca, ${res.items.length} bahan masuk ${kind === "belanja_modal" ? "belanja modal" : "operasional"}`);
      setRes(null); setPreview(null);
      if (fileRef.current) fileRef.current.value = "";
      loadRecent();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="split">
      <div className="stack">
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        {!preview ? (
          <div className="dropzone">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
            </svg>
            <div className="bold">Foto struk belanja</div>
            <div className="small muted">Nota pasar, toko sembako, atau tulisan tangan. Petung membaca barang dan harganya.</div>
            <div className="row">
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>Ambil foto</button>
              <button className="btn btn-ghost" onClick={() => onFile(new Blob(["demo"], { type: "image/png" }))}>Pakai contoh</button>
            </div>
          </div>
        ) : (
          <div className="card stack">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Foto struk" className="preview" />
            <button className="btn btn-ghost" onClick={() => fileRef.current?.click()}>Foto ulang</button>
          </div>
        )}
        {reading && <div className="card row"><span className="spinner" /> Membaca struk…</div>}

        {res && (
          <section className="card stack" aria-label="Hasil baca struk">
            <div>
              <div className="bold">{res.merchant}</div>
              <div className="small muted">{tanggal(res.date)}</div>
            </div>
            <div className="seg" role="radiogroup" aria-label="Jenis pengeluaran">
              <button type="button" role="radio" aria-checked={kind === "belanja_modal"} className={kind === "belanja_modal" ? "on" : ""} onClick={() => setKind("belanja_modal")}>Belanja modal (bahan)</button>
              <button type="button" role="radio" aria-checked={kind === "operasional"} className={kind === "operasional" ? "on" : ""} onClick={() => setKind("operasional")}>Operasional</button>
            </div>
            <div className="small muted">Periksa dulu, nama dan harga bisa diubah.</div>
            <OrderLines items={res.items} editName editPrice onChange={(items) => setRes({ ...res, items, total: sumItems(items) })} />
            <div className="row between"><span className="muted">Total</span><span className="total">{rupiah(sumItems(res.items))}</span></div>
            <button className="btn btn-primary btn-block" disabled={saving || !res.items.length} onClick={save}>{saving ? "Menyimpan…" : "Simpan pengeluaran"}</button>
          </section>
        )}
      </div>

      <aside className="card sticky">
        <div className="section-title">Pengeluaran terakhir</div>
        {recent.length === 0 && <Empty>Belum ada struk. Foto struk belanja, biar kami yang catat</Empty>}
        {recent.map((t) => (
          <div key={t.id} className="line" style={{ gridTemplateColumns: "1fr auto" }}>
            <div>
              <div className="row" style={{ gap: 6 }}>
                <span className={`tag ${t.type === "belanja_modal" ? "tag-modal" : "tag-ops"}`}>{t.type === "belanja_modal" ? "Bahan" : "Operasional"}</span>
                <span className="small muted">{new Date(t.at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}</span>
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
