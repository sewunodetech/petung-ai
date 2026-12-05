"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Empty } from "@/components/Empty";
import { api, type LineItem, type Transaction } from "@/lib/api";
import { jam, rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { OrderLines } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { LoadMore, usePaged } from "@/components/LoadMore";
import { VoiceReviewCard } from "@/components/VoiceReviewCard";
import { businessDateForInstant, businessInterval, needsVoiceReview } from "@/lib/closing";
import { getActiveCatalog, getStoreProfile, subscribeStore } from "@/lib/store";
import { parseOrderText } from "@/lib/parse";

const SAMPLES = [
  "nasi dua rendang satu ayam pop satu es teh dua",
  "nasi satu dendeng balado satu daun singkong satu",
  "makan karyawan nasi tiga gulai ikan dua telur balado satu",
];

export default function Owner() {
  const [on, setOn] = useState(false);
  const [forceStaff, setForceStaff] = useState(false);
  const [list, setList] = useState<Transaction[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ items: LineItem[]; type: Transaction["type"] } | null>(null);
  const [pending, setPending] = useState(0);
  const [typed, setTyped] = useState("");
  const [catalog, setCatalog] = useState(getActiveCatalog);
  const lastCapture = useRef({ text: "", at: 0 });
  const toast = useToast();

  const refresh = useCallback(async () => {
    const profile = getStoreProfile();
    const date = businessDateForInstant(new Date(), profile);
    const interval = businessInterval(date, profile);
    const all = await api.listTransactions({ from: interval.start.toISOString(), to: interval.end.toISOString() });
    setList(all.filter((t) => (t.type === "sale" || t.type === "staff_meal") && t.reviewStatus !== "discarded" && !(profile.onboardingComplete && t.isDemo)));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => subscribeStore(() => { setCatalog(getActiveCatalog()); refresh(); }), [refresh]);

  const record = async (text: string) => {
    if (!text.trim()) return;
    const now = Date.now();
    if (lastCapture.current.text === text.trim().toLowerCase() && now - lastCapture.current.at < 5000) return;
    lastCapture.current = { text: text.trim().toLowerCase(), at: now };
    setPending((p) => p + 1);
    try {
      const r = parseOrderText(text, getActiveCatalog());
      const type = forceStaff || r.kind === "staff_meal" ? "staff_meal" : "sale";
      const tx = await api.createTransaction({
        type, at: new Date().toISOString(), items: r.items, source: "voice", transcript: text,
        note: type === "staff_meal" ? "Konsumsi karyawan" : undefined,
        unmatched: r.unmatched, reviewStatus: "pending",
      });
      setList((l) => [tx, ...l]);
      toast.show(r.items.length && !r.unmatched.length ? "Masuk antrean cek sebelum dihitung" : "Ucapan disimpan untuk diperbaiki");
    } finally {
      setPending((p) => p - 1);
    }
  };

  const voice = useVoice({ continuous: true, onFinal: record });
  const toggle = () => { if (on) voice.stop(); else voice.start(); setOn(!on); };

  const page = usePaged(list, 8, 10);
  const sales = list.filter((t) => t.type === "sale" && !needsVoiceReview(t));
  const staff = list.filter((t) => t.type === "staff_meal" && !needsVoiceReview(t));
  const reviews = list.filter(needsVoiceReview);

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
              {pending > 0 && <div className="row small muted"><span className="spinner" /> Mencatat…</div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          )}
          <div className="seg" role="radiogroup" aria-label="Jenis catatan">
              <button type="button" role="radio" aria-checked={!forceStaff} className={!forceStaff ? "on" : ""} onClick={() => setForceStaff(false)}>Penjualan</button>
              <button type="button" role="radio" aria-checked={forceStaff} className={forceStaff ? "on" : ""} onClick={() => setForceStaff(true)}>Konsumsi karyawan</button>
          </div>
          <form className="type-row owner-type-row" onSubmit={(event) => { event.preventDefault(); record(typed); setTyped(""); }}>
            <label className="sr-only" htmlFor="owner-transcript">Ketik ucapan penjualan</label>
            <input id="owner-transcript" className="field" type="text" autoComplete="off" placeholder="Ketik ucapan untuk uji…" value={typed} onChange={(event) => setTyped(event.target.value)} />
            <button className="btn btn-soft" type="submit" disabled={!typed.trim()}>Catat</button>
          </form>
          <div className="row" style={{ flexWrap: "nowrap", overflowX: "auto", gap: 6, scrollbarWidth: "none" }}>
            <span className="small muted bold" style={{ flex: "none" }}>Coba:</span>
            {SAMPLES.slice(0, 3).map((s) => (
              <button key={s} type="button" className="btn btn-ghost small" style={{ minHeight: 40, padding: "4px 10px", flex: "none", maxWidth: 220, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} onClick={() => setTyped(s)}>“{s}”</button>
            ))}
          </div>
        </section>

        <section className="close-shortcut">
          <div>
            <strong>Tutup Hari & cek stok</strong>
            <p>Review suara yang belum pasti, lalu cocokkan stok fisik.</p>
          </div>
          <Link className="btn btn-primary compact-btn" href="/close">Buka</Link>
        </section>

        {reviews.length > 0 && (
          <section className="card stack">
            <div>
              <div className="section-title" style={{ margin: 0 }}>Perlu ditinjau ({reviews.length})</div>
              <p className="small muted">Belum masuk total sampai dikonfirmasi. Mic tetap bisa dipakai.</p>
            </div>
            {reviews.map((transaction) => <VoiceReviewCard key={transaction.id} transaction={transaction} catalog={catalog} onSaved={(next) => {
              setList((current) => next.reviewStatus === "discarded" ? current.filter((item) => item.id !== next.id) : current.map((item) => item.id === next.id ? next : item));
              toast.show(next.reviewStatus === "confirmed" ? "Catatan sudah dihitung" : "Catatan dibuang");
            }} />)}
          </section>
        )}

        <section className="card">
          <div className="row between" style={{ alignItems: "baseline" }}>
            <div className="section-title" style={{ margin: 0 }}>Transkrip hari ini</div>
            <span className="small muted">{list.length} catatan · {reviews.length} menunggu</span>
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
            {page.visible.filter((t) => !needsVoiceReview(t)).map((t) => editing === t.id && draft ? (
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
