"use client";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { api, type LineItem, type MenuItem } from "@/lib/api";
import { CATEGORY_ICON, CATEGORY_LABEL } from "@/lib/menu";
import { rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { MicButton } from "@/components/MicButton";
import { OrderLines, mergeItems } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { getActiveCatalog, subscribeStore } from "@/lib/store";
import { parseOrderText } from "@/lib/parse";

const EXAMPLE = "Nasi 2, rendang 1, perkedel 2, kuah gulai 1";

export default function Kasir() {
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<LineItem[]>([]);
  const [heard, setHeard] = useState("");
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [pending, setPending] = useState(0);
  const parsing = pending > 0;
  const [pay, setPay] = useState<"tunai" | "qris">("tunai");
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [sheet, setSheet] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const refresh = () => setMenu(getActiveCatalog());
    refresh();
    return subscribeStore(refresh);
  }, []);
  // ?demo preloads the example order (for presentations / screenshots)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (new URLSearchParams(location.search).has("demo")) handleText(EXAMPLE); }, []);

  const handleText = async (text: string) => {
    if (!text.trim()) return;
    setHeard(text);
    setPending((count) => count + 1);
    try {
      const r = parseOrderText(text, getActiveCatalog());
      setCart((c) => mergeItems(c, r.items));
      setUnmatched(r.unmatched);
      if (!r.items.length) toast.show("Hmm, menunya belum ketemu. Pilih manual ya");
      else toast.show(`Siap, ${r.items.length} menu masuk!`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setPending((count) => count - 1);
    }
  };

  const voice = useVoice({ onFinal: handleText });
  const voiceError = voice.error;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (voiceError) toast.show(voiceError); }, [voiceError]);
  const voiceNotice = voice.notice;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (voiceNotice) toast.show(voiceNotice); }, [voiceNotice]);
  const total = sumItems(cart);
  const count = cart.reduce((n, c) => n + c.qty, 0);
  const qtyOf = (id: string) => cart.find((c) => c.menuId === id)?.qty ?? 0;
  const grouped = useMemo(() => {
    const g = new Map<string, MenuItem[]>();
    menu.forEach((m) => g.set(m.category, [...(g.get(m.category) ?? []), m]));
    return [...g.entries()];
  }, [menu]);

  const checkout = async () => {
    setSaving(true);
    try {
      const saved = await api.createTransaction({
        type: "sale", at: new Date().toISOString(), items: cart, source: heard ? "voice" : "kasir",
        paymentMethod: pay, transcript: heard || undefined, reviewStatus: "confirmed",
      });
      toast.show(`Lunas ${rupiah(saved.total)}. Mantap, tercatat!`);
      setCart([]); setHeard(""); setUnmatched([]); setSheet(false);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack kasir">
      <div className="stack">
        <section className={`voice-hero ${voice.listening ? "on" : ""}`} aria-label="Pesan dengan suara">
          <MicButton big on={voice.listening} busy={voice.busy} onClick={voice.toggle} label={voice.listening ? "Selesai mendengar" : "Mulai dengar pesanan"} />
          <div className="voice-hint">{voice.listening ? (voice.processing > 0 ? "Memproses…" : "Mendengarkan… sebut pesanannya") : voice.processing > 0 ? "Memproses…" : "Tekan mic, pelanggan tinggal ngomong"}</div>
          <div className={`bubble ${heard || voice.interim ? "" : "ghost"}`} aria-live="polite">
            {heard && !voice.interim ? <>“{voice.listening && voice.transcript ? voice.transcript : heard}”</> : null}
            {voice.interim && <span className="interim">{voice.interim}</span>}
            {!heard && !voice.interim && <>Coba bilang: “Nasi 2, rendang 1”</>}
          </div>
          {parsing && <div className="row small muted"><span className="spinner" /> Mencocokkan menu…</div>}
          {unmatched.length > 0 && <div className="small" style={{ color: "var(--amber)" }}>Belum kenal: {unmatched.join(", ")}</div>}
          {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
          <form className="type-row" onSubmit={(e) => { e.preventDefault(); handleText(typed); setTyped(""); }}>
            <input className="field" placeholder="Atau ketik pesanan…" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Ketik pesanan" />
            <button className="btn btn-ghost" type="submit">Proses</button>
            <button className="btn btn-soft" type="button" onClick={() => handleText(EXAMPLE)}>Contoh</button>
          </form>
        </section>

        <section aria-label="Menu">
          {grouped.map(([cat, items]) => (
            <div key={cat} style={{ marginBottom: 12 }}>
              <div className="section-title"><Icon name={CATEGORY_ICON[cat as MenuItem["category"]]} size={16} /> {CATEGORY_LABEL[cat as MenuItem["category"]]}</div>
              <div className="menu-grid">
                {items.map((m) => {
                  const q = qtyOf(m.id);
                  return (
                    <button key={m.id} type="button" className={`menu-item ${q ? "sel" : ""}`}
                      onClick={() => setCart((c) => mergeItems(c, [{ menuId: m.id, name: m.name, qty: 1, price: m.price }]))}>
                      {q > 0 && <span key={q} className="qty">{q}</span>}
                      <span className="emoji"><Icon name={CATEGORY_ICON[m.category]} size={22} /></span>
                      <div className="name">{m.name}</div>
                      <div className="price">{rupiah(m.price)}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      </div>

      {sheet && <button className="scrim" type="button" onClick={() => setSheet(false)} aria-label="Tutup detail pesanan" />}
      <aside className={`paybar ${sheet ? "open" : ""}`} aria-label="Pesanan">
        <button type="button" className="paybar-head" onClick={() => setSheet((v) => !v)} aria-expanded={sheet}>
          <span className="grip" aria-hidden />
          <span className="row between" style={{ width: "100%" }}>
            <span className="stack" style={{ gap: 0, textAlign: "left" }}>
              <span className="small muted">{count ? `${count} item · lihat pesanan` : "Belum ada pesanan"}</span>
              <span className="total">{rupiah(total)}</span>
            </span>
            <span className="small bold" style={{ color: "var(--brand-text)" }}>{sheet ? "Tutup" : "Detail"}</span>
          </span>
        </button>
        {sheet && (
          <div className="paybar-body stack">
            <div className="row between">
              <div className="section-title" style={{ margin: 0 }}>Pesanan</div>
              {cart.length > 0 && <button className="btn btn-ghost" style={{ minHeight: 40, padding: "6px 12px" }} onClick={() => { setCart([]); setHeard(""); setUnmatched([]); setSheet(false); }}>Kosongkan</button>}
            </div>
            <OrderLines items={cart} onChange={setCart} />
            <div className="seg" role="radiogroup" aria-label="Metode bayar">
              {(["tunai", "qris"] as const).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={pay === p} className={pay === p ? "on" : ""} style={{ flex: 1 }} onClick={() => setPay(p)}>
                  {p === "tunai" ? "Tunai" : "QRIS"}
                </button>
              ))}
            </div>
          </div>
        )}
        <button className="btn btn-primary btn-block" disabled={!cart.length || saving || parsing} onClick={() => (sheet ? checkout() : setSheet(true))}>
          {saving ? "Menyimpan…" : sheet ? `Bayar ${rupiah(total)} · ${pay === "tunai" ? "Tunai" : "QRIS"}` : "Review & Bayar"}
        </button>
      </aside>
      {toast.node}
    </div>
  );
}
