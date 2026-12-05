"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { usePaged } from "@/components/LoadMore";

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

  const page = usePaged(list, 5, 10);
  // chat order: oldest at top, newest at bottom
  const shown = [...page.visible].reverse();
  const scroller = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const prevH = useRef<number | null>(null);
  const newest = list[0]?.id;
  // stick to the newest bubble when one arrives
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [newest]);
  // keep the viewport steady when older bubbles are prepended
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && prevH.current !== null) { el.scrollTop += el.scrollHeight - prevH.current; prevH.current = null; }
  }, [page.visible.length]);
  const loadOlder = useCallback(() => {
    if (scroller.current) prevH.current = scroller.current.scrollHeight;
    page.more();
  }, [page]);
  useEffect(() => {
    const el = topRef.current, root = scroller.current;
    if (!el || !root || !page.hasMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) loadOlder(); }, { root, rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, [page.hasMore, loadOlder]);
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
          <button type="button" className={`listen-card ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label="Mode Owner Sibuk" onClick={toggle}>
            <span className="listen-icon" aria-hidden>
              {on ? (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
              ) : (
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              )}
            </span>
            <span className="listen-text">
              <span className="listen-title">{on ? "Lagi dengerin…" : "Mulai dengar"}</span>
              <span className="listen-sub">{on ? "Tiap kalimat jadi satu catatan. Ketuk untuk berhenti." : "Mic nyala seharian. Sebut saja yang terjual."}</span>
            </span>
            {on && <span className="eq" aria-hidden><i /><i /><i /><i /></span>}
          </button>
          {(voice.interim || pending > 0 || voice.error) && (
            <div className="stack" style={{ gap: 4 }}>
              {voice.interim && <div className="bubble-me interim">{voice.interim}</div>}
              {pending > 0 && <div className="row small muted"><span className="spinner" /> Mencatat…</div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          )}
          <div className="row between">
            <div className="seg" role="radiogroup" aria-label="Jenis catatan">
              <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
              <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
            </div>
          </div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <span className="small muted bold">Coba ketuk:</span>
            {SAMPLES.slice(0, 3).map((s) => (
              <button key={s} className="btn btn-ghost small" style={{ minHeight: 36, padding: "6px 10px" }} onClick={() => record(s)}>“{s}”</button>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="section-title">Obrolan hari ini</div>
          {list.length === 0 && <Empty>Belum ada catatan hari ini. Nyalakan mic, sebut penjualannya</Empty>}
          <div className="chat-scroll" ref={scroller}>
          {page.hasMore && (
            <div ref={topRef} className="stack" style={{ gap: 8, marginBottom: 8 }}>
              {page.loading ? <><div className="skeleton skel-row" aria-label="Memuat" /><div className="skeleton skel-row" /></>
                : <button type="button" className="btn btn-ghost small" onClick={loadOlder}>Lihat {page.rest} obrolan sebelumnya</button>}
            </div>
          )}
          <div className="timeline">
            {shown.map((t, i) => (
              <Fragment key={t.id}>
              {(i === 0 || new Date(shown[i - 1].at).getHours() !== new Date(t.at).getHours()) && (
                <div className="hour-sep small muted">{String(new Date(t.at).getHours()).padStart(2, "0")}.00</div>
              )}
              <div className="chat">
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
                      {t.transcript && <div className="bubble-me">“{t.transcript}”</div>}
                      <div className="parsed">
                        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                          <span className={`tag ${t.type === "sale" ? "tag-sale" : "tag-staff"}`}>{t.type === "sale" ? "Penjualan" : <><Icon name="utensils" size={12} /> Makan karyawan</>}</span>
                          {t.source === "kasir" && <span className="tag tag-modal">Kasir</span>}
                          <time className="small muted" dateTime={t.at}>{jam(t.at)}</time>
                        </div>
                        <div style={{ marginTop: 4 }}>{t.items.map((i) => `${i.name} ×${i.qty}`).join(", ")}</div>
                        <div className="row between" style={{ marginTop: 6 }}>
                          <span className="bold" style={{ fontSize: 17 }}>{rupiah(t.total)}</span>
                          <button className="btn btn-ghost small" style={{ minHeight: 32, padding: "4px 12px" }} onClick={() => openEdit(t)}>Ubah</button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
              </Fragment>
            ))}
          </div>
          </div>
        </section>
      </div>

      <aside className="card stack">
        <div className="section-title" style={{ margin: 0 }}>Ringkasan hari ini</div>
        <div className="row between"><span className="muted">Penjualan ({sales.length} catatan)</span><span className="bold">{rupiah(sumItems(sales.map((t) => ({ qty: 1, price: t.total }))))}</span></div>
        <div className="row between"><span className="muted">Konsumsi karyawan</span><span className="bold" style={{ color: "var(--amber)" }}>{rupiah(staff.reduce((s, t) => s + t.total, 0))}</span></div>
        <p className="small muted" style={{ margin: 0 }}>Konsumsi karyawan dicatat sebagai biaya operasional, tidak ditagih.</p>
      </aside>
      {toast.node}
    </div>
  );
}
