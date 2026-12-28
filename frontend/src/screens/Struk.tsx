"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { API_MODE, api, type ReceiptCategory, type ReceiptItem, type ReceiptResult, type Transaction } from "@/lib/api";
import { receiptTimestamp, todayWIB } from "@/lib/date";
import { compressImage } from "@/lib/image";
import { rupiah, sumItems } from "@/lib/format";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { ADJUSTMENT_NAME, categoryLabel, splitReceipt, UNCERTAIN_LABEL } from "@/lib/receipt";
import { ensureFeatureAccess } from "@/lib/voucher-gate";

const QUICK_EXPENSES: Array<{ label: string; merchant: string; item: ReceiptItem }> = [
  { label: "Belanja pasar", merchant: "Pasar tradisional", item: { name: "Bahan masakan", qty: 1, price: 0, category: "belanja_modal" } },
  { label: "Gas LPG", merchant: "Agen gas", item: { name: "Gas LPG 3 kg", qty: 1, unit: "tabung", price: 22000, category: "operasional" } },
  { label: "Token listrik", merchant: "PLN", item: { name: "Token listrik", qty: 1, price: 100000, category: "operasional" } },
  { label: "Plastik / kemasan", merchant: "Toko plastik", item: { name: "Plastik & kemasan", qty: 1, price: 0, category: "operasional" } },
];

export default function Struk() {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [res, setRes] = useState<ReceiptResult | null>(null);
  const [savedTypes, setSavedTypes] = useState<Set<ReceiptCategory>>(new Set());
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState<Transaction[]>([]);
  const toast = useToast();

  const loadRecent = async () => {
    try {
      setRecent(await api.listTransactions({ types: ["belanja_modal", "operasional"], limit: 8 }));
    } catch (e) {
      toast.show((e as Error).message);
    }
  };
  useEffect(() => { loadRecent(); }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const openPicker = async (ref: React.RefObject<HTMLInputElement | null>) => {
    if (!(await ensureFeatureAccess())) return;
    ref.current?.click();
  };

  const startManualWithAccess = async (preset?: typeof QUICK_EXPENSES[number]) => {
    if (!(await ensureFeatureAccess())) return;
    startManual(preset);
  };

  const onFile = async (f: Blob | undefined) => {
    if (!f) return;
    setRes(null);
    setSavedTypes(new Set());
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

  const startManual = (preset?: typeof QUICK_EXPENSES[number]) => {
    setPreview(null);
    setSavedTypes(new Set());
    setRes({
      merchant: preset?.merchant ?? "",
      date: todayWIB(),
      items: [preset ? { ...preset.item } : { name: "", qty: 1, price: 0, category: "belanja_modal" }],
      total: 0,
    });
  };

  const addItem = () => {
    if (!res) return;
    setRes({
      ...res,
      items: [...res.items, { name: "", qty: 1, price: 0, category: "belanja_modal" }],
    });
  };

  const currentSum = res ? sumItems(res.items) : 0;

  const save = async () => {
    if (!res) return;
    const validItems = res.items.filter((item) => item.name.trim());
    if (!validItems.length) {
      toast.show("Isi minimal 1 nama barang");
      return;
    }
    setSaving(true);
    try {
      const at = receiptTimestamp(res.date);
      const groups = splitReceipt(validItems.map((item) => ({ ...item, name: item.name.trim() })));
      const done = new Set(savedTypes);
      for (const g of groups) {
        if (done.has(g.type)) continue;
        await api.createTransaction({ type: g.type, at, items: g.items, source: preview ? "receipt" : "manual", note: res.merchant.trim() || undefined });
        done.add(g.type);
        setSavedTypes(new Set(done));
      }
      toast.show(`Pengeluaran tersimpan (${rupiah(sumItems(validItems))})`);
      setRes(null); setPreview(null); setSavedTypes(new Set());
      if (cameraRef.current) cameraRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
      loadRecent();
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const removeRecent = async (id: string) => {
    try {
      await api.deleteTransaction(id);
      setRecent((current) => current.filter((item) => item.id !== id));
      toast.show("Pengeluaran dihapus");
    } catch (e) {
      toast.show((e as Error).message || "Gagal menghapus pengeluaran");
    }
  };

  return (
    <div className="split">
      <div className="stack">
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" disabled={reading || saving} hidden onChange={(e) => onFile(e.target.files?.[0])} />
        <input ref={galleryRef} type="file" accept="image/*" disabled={reading || saving} hidden onChange={(e) => onFile(e.target.files?.[0])} />
        {!preview && !res ? (
          <div className="dropzone">
            <svg width="120" height="96" viewBox="0 0 120 96" fill="none" aria-hidden>
              <path d="M30 10h44v70l-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4-5.5-4-5.5 4z" fill="#fff" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round" />
              <path d="M38 24h28M38 34h20M38 44h24M38 56h28" stroke="var(--muted)" strokeWidth="2.5" strokeLinecap="round" />
              <rect x="62" y="40" width="48" height="36" rx="10" fill="var(--brand)" />
              <path d="M76 40l4-6h12l4 6" fill="var(--brand)" />
              <circle cx="86" cy="58" r="10" fill="#fff" /><circle cx="86" cy="58" r="5" fill="var(--brand)" />
            </svg>
            <div className="drop-title">Catat belanja & struk</div>
            <div className="small muted">Foto struk pasar/sembako, ambil dari galeri WhatsApp, atau catat manual tanpa struk.</div>
            <div className="row" style={{ width: "100%", flexWrap: "wrap" }}>
              <button className="btn btn-primary" style={{ flex: 1 }} disabled={reading || saving} onClick={() => void openPicker(cameraRef)}><Icon name="camera" /> Kamera</button>
              <button className="btn btn-ghost" style={{ flex: 1, background: "#fff" }} disabled={reading || saving} onClick={() => void openPicker(galleryRef)}>Galeri</button>
            </div>
            <div className="row" style={{ width: "100%" }}>
              <button className="btn btn-soft btn-block" disabled={reading || saving} onClick={() => void startManualWithAccess()}>+ Catat pengeluaran manual (tanpa struk)</button>
              {API_MODE === "mock" && (
                <button className="btn btn-ghost" style={{ background: "#fff" }} disabled={reading || saving} onClick={() => onFile(new Blob(["demo"], { type: "image/png" }))}>Contoh</button>
              )}
            </div>
            <div className="chip-row" style={{ justifyContent: "center" }}>
              {QUICK_EXPENSES.map((preset) => (
                <button key={preset.label} type="button" className="chip" style={{ background: "#fff" }} onClick={() => void startManualWithAccess(preset)}>
                  + {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : preview ? (
          <div className="card stack">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Foto struk" className="preview" />
            <div className="row">
              <button className="btn btn-ghost" style={{ flex: 1 }} disabled={reading || saving} onClick={() => void openPicker(cameraRef)}>Foto ulang</button>
              <button className="btn btn-ghost" style={{ flex: 1 }} disabled={reading || saving} onClick={() => void openPicker(galleryRef)}>Ganti galeri</button>
            </div>
          </div>
        ) : null}
        {reading && <div className="card row"><span className="spinner" /> Membaca struk…</div>}

        {res && (
          <fieldset className="receipt stack" aria-label="Detail pengeluaran" disabled={saving} style={{ margin: 0, minWidth: 0 }}>
            <div className="row between">
              <div className="small muted bold"><Icon name="receipt" size={14} /> {preview ? "STRUK KEBACA" : "CATAT PENGELUARAN"}</div>
              <button type="button" className="btn btn-ghost compact-btn" onClick={() => { setRes(null); setPreview(null); }}>Batal</button>
            </div>
            <label className="stack small" style={{ gap: 4 }}>
              Nama toko / keterangan (opsional)
              <input className="field" type="text" placeholder="Contoh: Pasar Beringharjo, Agen Gas" value={res.merchant} disabled={saving}
                onChange={(e) => setRes({ ...res, merchant: e.target.value })} />
            </label>
            <label className="stack small" style={{ gap: 4 }}>
              Tanggal belanja
              <input className="field" type="date" required value={res.date} disabled={saving}
                onChange={(e) => setRes({ ...res, date: e.target.value })} />
            </label>
            <div className="small muted">Nama dan harga bisa diubah bebas. Ketuk label untuk ganti Bahan/Operasional.</div>
            <OrderLines items={res.items} editName editPrice
              onChange={(items) => setRes({ ...res, items: (items as ReceiptItem[]).map((it) => {
                const old = res.items.find((o) => o === it || (o.name === it.name && o.price === it.price));
                return old ? it : { ...it, uncertain: false };
              }) })}
              tag={(i) => {
                const c = res.items[i].category;
                return (<>
                  <button type="button" className={`tag tag-btn ${c === "belanja_modal" ? "tag-bahan" : "tag-ops"}`}
                    aria-label={`Kategori ${res.items[i].name}: ${categoryLabel(c)}, ketuk untuk ganti`}
                    onClick={() => setRes({ ...res, items: res.items.map((it, k) => k === i ? { ...it, category: c === "belanja_modal" ? "operasional" : "belanja_modal" } : it) })}>
                    {categoryLabel(c)} ⇄
                  </button>
                  {res.items[i].uncertain && <span className="tag tag-check" title="Tulisan kurang jelas, cocokkan dengan foto">{UNCERTAIN_LABEL}</span>}
                </>);
              }} />
            <button type="button" className="btn btn-ghost compact-btn" onClick={addItem}>+ Tambah barang</button>
            {(["belanja_modal", "operasional"] as const).map((c) => (
              <div key={c} className="row between small">
                <span><span className={`tag ${c === "belanja_modal" ? "tag-bahan" : "tag-ops"}`}>{categoryLabel(c)}</span> subtotal</span>
                <span className="bold">{rupiah(sumItems(res.items.filter((it) => it.category === c)))}</span>
              </div>
            ))}
            <div className="row between receipt-total">
              <span className="bold">Total disimpan</span>
              <span className="total">{rupiah(currentSum)}</span>
            </div>
            {preview && res.total > 0 && currentSum !== res.total && (
              <div className="small receipt-warn stack" style={{ gap: 6 }} role="status">
                <span>Total tercetak di struk: {rupiah(res.total)} (selisih {rupiah(Math.abs(res.total - currentSum))}).</span>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {res.total > currentSum && (
                    <button type="button" className="btn btn-ghost compact-btn" style={{ background: "#fff" }} onClick={() => setRes({
                      ...res,
                      items: [...res.items, { name: ADJUSTMENT_NAME, qty: 1, price: res.total - currentSum, category: "operasional" }],
                    })}>Tambah selisih {rupiah(res.total - currentSum)}</button>
                  )}
                  <button type="button" className="btn btn-ghost compact-btn" style={{ background: "#fff" }} onClick={() => setRes({ ...res, total: currentSum })}>Pakai {rupiah(currentSum)}</button>
                </div>
              </div>
            )}
            <button className="btn btn-primary btn-block" disabled={saving || !res.items.some((i) => i.name.trim()) || !res.date} onClick={save}>
              {saving ? "Menyimpan…" : `Simpan pengeluaran ${rupiah(currentSum)}`}
            </button>
          </fieldset>
        )}
      </div>

      <aside className="card">
        <div className="section-title">Pengeluaran terakhir</div>
        {recent.length === 0 && <Empty>Belum ada pengeluaran. Foto struk atau catat manual</Empty>}
        {recent.map((t) => (
          <div key={t.id} className="line" style={{ gridTemplateColumns: "1fr auto auto" }}>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <span className={`tag ${t.type === "belanja_modal" ? "tag-bahan" : "tag-ops"}`}>{t.type === "belanja_modal" ? "Bahan" : "Operasional"}</span>
                <span className="small muted">{new Date(t.at).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" })}</span>
              </div>
              <div className="small" style={{ marginTop: 4 }}>{t.note || t.items.map((i) => i.name).join(", ")}</div>
            </div>
            <div className="bold">{rupiah(t.total)}</div>
            <button type="button" className="icon-btn compact-icon" aria-label="Hapus pengeluaran" onClick={() => void removeRecent(t.id)}>×</button>
          </div>
        ))}
      </aside>
      {toast.node}
    </div>
  );
}
