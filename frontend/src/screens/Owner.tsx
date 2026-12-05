"use client";
import { useCallback, useEffect, useState } from "react";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { MicButton } from "@/components/MicButton";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";

const SAMPLES = [
  "nasi dua rendang satu ayam pop satu es teh dua",
  "nasi satu dendeng balado satu daun singkong satu",
  "makan karyawan nasi tiga gulai ikan dua telur balado satu",
];

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

export default function Owner() {
  const [on, setOn] = useState(false);
  const [forceStaff, setForceStaff] = useState(false);
  const [list, setList] = useState<Transaction[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ items: LineItem[]; type: Transaction["type"] } | null>(null);
  const [pending, setPending] = useState(0);
  const toast = useToast();

  const refresh = useCallback(async () => {
    const all = await api.listTransactions({ from: startOfToday() });
    setList(all.filter((t) => t.type === "sale" || t.type === "staff_meal"));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const record = async (text: string) => {
    if (!text.trim()) return;
    setPending((p) => p + 1);
    try {
      const r = await api.parseOrder(text, "owner");
      if (!r.items.length) { toast.show(`Hmm, belum paham: “${text}”`); return; }
      const type = forceStaff || r.kind === "staff_meal" ? "staff_meal" : "sale";
      const tx = await api.createTransaction({
        type, at: new Date().toISOString(), items: r.items, source: "voice", transcript: text,
        note: type === "staff_meal" ? "Konsumsi karyawan" : undefined,
      });
      setList((l) => [tx, ...l]);
      toast.show(`Tercatat. ${r.items.map((i) => `${i.name} ${i.qty}`).join(", ")}, ${rupiah(tx.total)}`);
    } finally {
      setPending((p) => p - 1);
    }
  };

  const voice = useVoice({ continuous: true, onFinal: record });
  const toggle = () => { if (on) voice.stop(); else voice.start(); setOn(!on); };

  const sales = list.filter((t) => t.type === "sale");
  const staff = list.filter((t) => t.type === "staff_meal");

  const openEdit = (t: Transaction) => { setEditing(t.id); setDraft({ items: t.items.map((x) => ({ ...x })), type: t.type }); };
  const saveEdit = async () => {
    if (!editing || !draft) return;
    if (!draft.items.length) return remove(editing);
    const t = await api.updateTransaction(editing, { items: draft.items, type: draft.type });
    setList((l) => l.map((x) => (x.id === t.id ? t : x)));
    setEditing(null);
    toast.show("Sip, catatan diperbarui");
  };
  const remove = async (id: string) => {
    await api.deleteTransaction(id);
    setList((l) => l.filter((x) => x.id !== id));
    setEditing(null);
    toast.show("Oke, catatan dihapus");
  };

  return (
    <div className="split">
      <div className="stack">
        <section className="card stack">
          <div className="row between">
            <div>
              <div className="bold">Mode Owner Sibuk</div>
              <div className="small muted">Mic menyala terus. Sebut saja yang terjual, harga diambil dari menu.</div>
            </div>
            <button type="button" className={`switch ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label="Mode Owner Sibuk" onClick={toggle} />
          </div>
          <div className="row" style={{ gap: 16 }}>
            <MicButton on={voice.listening} onClick={toggle} label={on ? "Matikan mic" : "Nyalakan mic"} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="small muted">{voice.listening ? "Mendengarkan… (tiap kalimat jadi satu catatan)" : "Mic mati"}</div>
              <div className="transcript">
                {voice.interim ? <span className="interim">{voice.interim}</span> : <span className="small muted">Contoh: “nasi dua rendang satu es teh dua”</span>}
              </div>
              {pending > 0 && <div className="row small muted"><span className="spinner" /> Mencatat…</div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          </div>
          <div className="row between">
            <div className="seg" role="radiogroup" aria-label="Jenis catatan">
              <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
              <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
            </div>
          </div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <span className="small muted">Coba:</span>
            {SAMPLES.map((s) => (
              <button key={s} className="btn btn-ghost small" style={{ minHeight: 36, padding: "6px 10px" }} onClick={() => record(s)}>“{s}”</button>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="section-title">Catatan hari ini</div>
          {list.length === 0 && <Empty>Belum ada catatan hari ini. Nyalakan mic, sebut penjualannya</Empty>}
          <div className="timeline">
            {list.map((t) => (
              <div key={t.id} className="tx" style={{ paddingBottom: 10, borderBottom: "1px solid var(--line)" }}>
                <time dateTime={t.at}>{jam(t.at)}</time>
                <div style={{ minWidth: 0 }}>
                  {editing === t.id && draft ? (
                    <div className="stack">
                      <div className="seg">
                        <button type="button" className={draft.type === "sale" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "sale" })}>Penjualan</button>
                        <button type="button" className={draft.type === "staff_meal" ? "on" : ""} onClick={() => setDraft({ ...draft, type: "staff_meal" })}>Karyawan</button>
                      </div>
                      <OrderLines items={draft.items} onChange={(items) => setDraft({ ...draft, items })} />
                      <div className="row">
                        <button className="btn btn-primary" onClick={saveEdit}>Simpan {rupiah(sumItems(draft.items))}</button>
                        <button className="btn btn-ghost" onClick={() => setEditing(null)}>Batal</button>
                        <button className="btn btn-ghost" style={{ color: "var(--red)" }} onClick={() => remove(t.id)}>Hapus</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                        <span className={`tag ${t.type === "sale" ? "tag-sale" : "tag-staff"}`}>{t.type === "sale" ? "Penjualan" : "Konsumsi karyawan"}</span>
                        {t.source === "kasir" && <span className="tag tag-modal">Kasir</span>}
                      </div>
                      <div style={{ marginTop: 4 }}>{t.items.map((i) => `${i.name} ×${i.qty}`).join(", ")}</div>
                      {t.transcript && <div className="small muted">“{t.transcript}”</div>}
                    </>
                  )}
                </div>
                {editing !== t.id && (
                  <div style={{ textAlign: "right" }}>
                    <div className="bold">{rupiah(t.total)}</div>
                    <button className="btn btn-ghost small" style={{ minHeight: 32, padding: "4px 10px", marginTop: 4 }} onClick={() => openEdit(t)}>Ubah</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <aside className="card stack sticky">
        <div className="section-title" style={{ margin: 0 }}>Ringkasan hari ini</div>
        <div className="row between"><span className="muted">Penjualan ({sales.length} catatan)</span><span className="bold">{rupiah(sumItems(sales.map((t) => ({ qty: 1, price: t.total }))))}</span></div>
        <div className="row between"><span className="muted">Konsumsi karyawan</span><span className="bold" style={{ color: "var(--amber)" }}>{rupiah(staff.reduce((s, t) => s + t.total, 0))}</span></div>
        <p className="small muted" style={{ margin: 0 }}>Konsumsi karyawan dicatat sebagai biaya operasional, tidak ditagih.</p>
      </aside>
      {toast.node}
    </div>
  );
}
