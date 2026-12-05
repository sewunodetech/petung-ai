"use client";
import { useEffect, useMemo, useState } from "react";
import { api, type LineItem, type MenuItem } from "@/lib/api";
import { CATEGORY_LABEL, SEED_MENU } from "@/lib/menu";
import { rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { MicButton } from "@/components/MicButton";
import { OrderLines, mergeItems } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";

const EXAMPLE = "Nasi 2, rendang 1, perkedel 2, kuah gulai 1";

export default function Kasir() {
  const [menu, setMenu] = useState<MenuItem[]>(SEED_MENU); // render instantly, refresh from API
  const [cart, setCart] = useState<LineItem[]>([]);
  const [heard, setHeard] = useState("");
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [pay, setPay] = useState<"tunai" | "qris">("tunai");
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const toast = useToast();

  useEffect(() => { api.getMenu().then(setMenu); }, []);
  // ?demo preloads the example order (for presentations / screenshots)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (new URLSearchParams(location.search).has("demo")) handleText(EXAMPLE); }, []);

  const handleText = async (text: string) => {
    if (!text.trim()) return;
    setHeard(text);
    setParsing(true);
    try {
      const r = await api.parseOrder(text, "kasir");
      setCart((c) => mergeItems(c, r.items));
      setUnmatched(r.unmatched);
      if (!r.items.length) toast.show("Hmm, menunya belum ketemu. Pilih manual ya");
      else toast.show(`Siap, ${r.items.length} menu masuk!`);
    } finally {
      setParsing(false);
    }
  };

  const voice = useVoice({ onFinal: handleText });
  const total = sumItems(cart);
  const qtyOf = (id: string) => cart.find((c) => c.menuId === id)?.qty ?? 0;
  const grouped = useMemo(() => {
    const g = new Map<string, MenuItem[]>();
    menu.forEach((m) => g.set(m.category, [...(g.get(m.category) ?? []), m]));
    return [...g.entries()];
  }, [menu]);

  const checkout = async () => {
    setSaving(true);
    try {
      await api.createTransaction({
        type: "sale", at: new Date().toISOString(), items: cart, source: heard ? "voice" : "kasir",
        paymentMethod: pay, transcript: heard || undefined,
      });
      toast.show(`Lunas ${rupiah(total)}. Mantap, tercatat!`);
      setCart([]); setHeard(""); setUnmatched([]);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="split">
      <div className="stack">
        <section className="card stack" aria-label="Pesan dengan suara">
          <div className="row" style={{ gap: 16 }}>
            <MicButton on={voice.listening} busy={voice.busy} onClick={voice.toggle} label={voice.listening ? "Selesai mendengar" : "Mulai dengar pesanan"} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="small muted">{voice.listening ? "Lagi dengerin pelanggan…" : "Tekan mic, pelanggan sebut pesanannya"}</div>
              <div className="transcript">
                {heard && !voice.interim ? <>“{heard}”</> : null}
                {voice.interim && <span className="interim">{voice.interim}</span>}
                {!heard && !voice.interim && <span className="muted small">Contoh: “{EXAMPLE}”</span>}
              </div>
              {parsing && <div className="row small muted"><span className="spinner" /> Mencocokkan menu…</div>}
              {unmatched.length > 0 && <div className="small" style={{ color: "var(--amber)" }}>Tidak dikenali: {unmatched.join(", ")}</div>}
              {voice.error && <div className="small" style={{ color: "var(--red)" }}>{voice.error}</div>}
            </div>
          </div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); handleText(typed); setTyped(""); }}>
            <input className="field" placeholder="Atau ketik pesanan…" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Ketik pesanan" />
            <button className="btn btn-ghost" type="submit">Proses</button>
            <button className="btn btn-ghost" type="button" onClick={() => handleText(EXAMPLE)}>Contoh</button>
          </form>
        </section>

        <section aria-label="Menu">
          {grouped.map(([cat, items]) => (
            <div key={cat} style={{ marginBottom: 12 }}>
              <div className="section-title">{CATEGORY_LABEL[cat as MenuItem["category"]]}</div>
              <div className="menu-grid">
                {items.map((m) => {
                  const q = qtyOf(m.id);
                  return (
                    <button key={m.id} type="button" className={`menu-item ${q ? "sel" : ""}`}
                      onClick={() => setCart((c) => mergeItems(c, [{ menuId: m.id, name: m.name, qty: 1, price: m.price }]))}>
                      {q > 0 && <span key={q} className="qty">{q}</span>}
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

      <aside className="card stack sticky" aria-label="Pesanan">
        <div className="row between">
          <div className="section-title" style={{ margin: 0 }}>Pesanan</div>
          {cart.length > 0 && <button className="btn btn-ghost" style={{ minHeight: 36, padding: "6px 12px" }} onClick={() => { setCart([]); setHeard(""); setUnmatched([]); }}>Kosongkan</button>}
        </div>
        <OrderLines items={cart} onChange={setCart} />
        <div className="row between">
          <span className="muted">Total</span>
          <span className="total">{rupiah(total)}</span>
        </div>
        <div className="seg" role="radiogroup" aria-label="Metode bayar">
          {(["tunai", "qris"] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={pay === p} className={pay === p ? "on" : ""} onClick={() => setPay(p)}>
              {p === "tunai" ? "Tunai" : "QRIS"}
            </button>
          ))}
        </div>
        <button className="btn btn-primary btn-block" disabled={!cart.length || saving} onClick={checkout}>
          {saving ? "Menyimpan…" : `Bayar ${rupiah(total)}`}
        </button>
      </aside>
      {toast.node}
    </div>
  );
}
