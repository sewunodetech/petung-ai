"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type MenuItem, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { recordVoiceOrder, saveVoiceDraft, type VoiceDraft } from "@/lib/voiceOrders";
import { OrderLines, mergeItems } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { LoadMore, usePaged } from "@/components/LoadMore";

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
  const [heard, setHeard] = useState("");
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [reviews, setReviews] = useState<VoiceDraft[]>([]);
  const [savingReviews, setSavingReviews] = useState<string[]>([]);
  const reviewLocks = useRef(new Set<string>());
  const toast = useToast();

  const refresh = useCallback(async () => {
    // Warm the menu cache while loading today's transactions.
    const [all, menu] = await Promise.all([api.listTransactions({ from: startOfToday() }), api.getMenu()]);
    setMenu(menu);
    setList(all.filter((t) => t.type === "sale" || t.type === "staff_meal"));
  }, []);
  useEffect(() => { refresh().catch((e) => toast.show((e as Error).message)); }, [refresh]);

  const record = async (text: string) => {
    if (!text.trim()) return;
    setHeard(text);
    setPending((p) => p + 1);
    try {
      const result = await recordVoiceOrder(api, text, forceStaff);
      if (result.kind === "review") {
        setReviews((entries) => [...entries, result.draft]);
        toast.show("Ada ucapan yang perlu diperiksa. Draft sudah disiapkan.");
        return;
      }
      if (result.kind === "empty") { toast.show(`Hmm, belum paham: “${text}”`); return; }
      setList((entries) => [result.transaction, ...entries]);
      toast.show(`Tercatat. ${rupiah(result.transaction.total)}`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setPending((p) => p - 1);
    }
  };

  const updateReview = (reviewId: string, patch: Partial<VoiceDraft>) => {
    setReviews((entries) => entries.map((entry) => entry.reviewId === reviewId ? { ...entry, ...patch } : entry));
  };
  const matchWord = (reviewId: string, wordIndex: number, menuId: string) => {
    const item = menu.find((entry) => entry.id === menuId);
    if (!item) return;
    setReviews((entries) => entries.map((entry) => entry.reviewId === reviewId ? {
      ...entry,
      items: mergeItems(entry.items, [{ menuId: item.id, name: item.name, price: item.price, qty: 1 }]),
      unmatched: entry.unmatched.filter((_, index) => index !== wordIndex),
    } : entry));
  };
  const confirmReview = async (entry: VoiceDraft) => {
    if (reviewLocks.current.has(entry.reviewId)) return;
    reviewLocks.current.add(entry.reviewId);
    setSavingReviews((ids) => [...ids, entry.reviewId]);
    try {
      const tx = await saveVoiceDraft(api, {
        ...entry, note: entry.type === "staff_meal" ? "Konsumsi karyawan" : undefined,
      });
      setList((entries) => [tx, ...entries]);
      setReviews((entries) => entries.filter((draft) => draft.reviewId !== entry.reviewId));
      toast.show(`Tercatat. ${rupiah(tx.total)}`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      reviewLocks.current.delete(entry.reviewId);
      setSavingReviews((ids) => ids.filter((id) => id !== entry.reviewId));
    }
  };

  const voice = useVoice({ continuous: true, onFinal: record });
  const toggle = () => { if (on) voice.stop(); else voice.start(); setOn(!on); };

  const page = usePaged(list, 8, 10);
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
          <button type="button" className={`listen-card ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label="Catat Seharian" onClick={toggle}>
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
          {(pending > 0 || voice.error) && (
            <div className="stack" style={{ gap: 4 }}>
              {pending > 0 && <div role="status" className="stack" style={{ gap: 4 }}><span>“{heard}”</span><span className="row small muted"><span className="spinner" /> Mencocokkan menu dan mencatat…</span></div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          )}
          <div className="seg" role="radiogroup" aria-label="Jenis catatan">
              <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
              <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
          </div>
          <div className="row" style={{ flexWrap: "nowrap", overflowX: "auto", gap: 6, scrollbarWidth: "none" }}>
            <span className="small muted bold" style={{ flex: "none" }}>Coba:</span>
            {SAMPLES.slice(0, 3).map((s) => (
              <button key={s} className="btn btn-ghost small" style={{ minHeight: 32, padding: "4px 10px", flex: "none", maxWidth: 220, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} onClick={() => record(s)}>“{s}”</button>
            ))}
          </div>
        </section>

        {reviews.map((entry) => (
          <fieldset key={entry.reviewId} className="card stack" disabled={savingReviews.includes(entry.reviewId)} style={{ minWidth: 0, margin: 0 }}>
            <legend className="bold">Periksa ucapan</legend>
            <div>“{entry.transcript}”</div>
            <label className="stack small" style={{ gap: 4 }}>
              Jenis catatan
              <select className="field" value={entry.type} onChange={(e) => updateReview(entry.reviewId, { type: e.target.value as VoiceDraft["type"] })}>
                <option value="sale">Penjualan</option>
                <option value="staff_meal">Konsumsi karyawan</option>
              </select>
            </label>
            {entry.unmatched.map((word, index) => (
              <label key={`${index}-${word}`} className="stack small" style={{ gap: 4 }}>
                Belum dikenali · {word}
                <select className="field" value="" onChange={(e) => matchWord(entry.reviewId, index, e.target.value)}>
                  <option value="">Cocokkan ke menu…</option>
                  {menu.map((item) => <option key={item.id} value={item.id}>{item.name} · {rupiah(item.price)}</option>)}
                </select>
              </label>
            ))}
            <OrderLines items={entry.items} onChange={(items) => updateReview(entry.reviewId, { items })} />
            <div className="row between"><span>Total</span><span className="bold">{rupiah(sumItems(entry.items))}</span></div>
            <div className="row">
              <button className="btn btn-primary" disabled={!entry.items.length} onClick={() => confirmReview(entry)}>
                {savingReviews.includes(entry.reviewId) ? "Menyimpan…" : entry.unmatched.length ? "Simpan item yang dikenali" : "Simpan catatan"}
              </button>
              <button className="btn btn-ghost" onClick={() => setReviews((entries) => entries.filter((draft) => draft.reviewId !== entry.reviewId))}>Buang draft</button>
            </div>
          </fieldset>
        ))}

        <section className="card">
          <div className="row between" style={{ alignItems: "baseline" }}>
            <div className="section-title" style={{ margin: 0 }}>Transkrip hari ini</div>
            <span className="small muted">{list.length} catatan</span>
          </div>
          <div className="row between small" style={{ margin: "6px 0 4px" }}>
            <span className="muted">Total penjualan hari ini</span>
            <span className="bold" style={{ fontSize: 15 }}>{rupiah(sales.reduce((s, t) => s + t.total, 0))}</span>
          </div>
          {staff.length > 0 && <div className="small muted" style={{ marginBottom: 4 }}>Konsumsi karyawan {rupiah(staff.reduce((s, t) => s + t.total, 0))} (biaya, tidak ditagih)</div>}
          {on && (
            <div className="tx-live" aria-live="polite">
              <span className="tx-dot" aria-hidden />
              <span>{voice.interim || "Mendengarkan…"}</span>
            </div>
          )}
          {list.length === 0 && <Empty>Belum ada catatan hari ini. Nyalakan mic, sebut penjualannya</Empty>}
          <div className="chat-scroll">
            {page.visible.map((t) => editing === t.id && draft ? (
              <div key={t.id} className="stack" style={{ padding: "10px 0", borderBottom: "1px solid var(--line)" }}>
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
              <button key={t.id} type="button" className="tx-row" onClick={() => openEdit(t)} aria-label={`Ubah catatan ${jam(t.at)}`}>
                <time className="tx-time" dateTime={t.at}>{jam(t.at)}</time>
                <span style={{ minWidth: 0 }}>
                  <span className="tx-text">{t.transcript || t.items.map((i) => `${i.name} ${i.qty}`).join(", ")}</span>
                  <span className="tx-meta" style={{ display: "block" }}>
                    {t.type === "staff_meal" && <span className="tag tag-staff"><Icon name="utensils" size={10} /> Karyawan</span>}
                    {t.source === "kasir" && <span className="tag tag-modal">Kasir</span>}
                    {t.items.map((i) => `${i.name} x${i.qty}`).join(", ")} · {rupiah(t.total)}
                  </span>
                </span>
              </button>
            ))}
            <LoadMore hasMore={page.hasMore} loading={page.loading} rest={page.rest} onMore={page.more} />
          </div>
        </section>
      </div>
      {toast.node}
    </div>
  );
}
