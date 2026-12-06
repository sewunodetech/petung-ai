"use client";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { API_MODE, api, type LineItem, type MenuCategory, type MenuItem } from "@/lib/api";
import { CATEGORY_ICON, CATEGORY_LABEL } from "@/lib/menu";
import { rupiah, sumItems } from "@/lib/format";
import { useVoice } from "@/lib/useVoice";
import { MicButton } from "@/components/MicButton";
import { OrderLines, mergeItems } from "@/components/OrderLines";
import { useToast } from "@/components/Toast";
import { getActiveCatalog, hydrateCatalogFromServer, subscribeStore } from "@/lib/store";
import { parseOrderText } from "@/lib/parse";
import { appendDevLog } from "@/lib/dev-log";
import { hasCorrectionOrNuance } from "@/lib/unmatched";

const EXAMPLE = "Nasi 2, rendang 1, perkedel 2, kuah gulai 1";

function cashSuggestions(total: number): number[] {
  if (total <= 0) return [];
  const candidates = [10000, 20000, 50000, 100000, 150000, 200000];
  const higher = candidates.filter((v) => v > total).slice(0, 3);
  return [total, ...higher];
}

export default function Kasir() {
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<LineItem[]>([]);
  const [heard, setHeard] = useState("");
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [pending, setPending] = useState(0);
  const parsing = pending > 0;
  const [pay, setPay] = useState<"tunai" | "qris">("tunai");
  const [cashPaid, setCashPaid] = useState("");
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [activeCat, setActiveCat] = useState<MenuCategory | "all">("all");
  const [sheet, setSheet] = useState(false);
  const [addingCustom, setAddingCustom] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const toast = useToast();

  useEffect(() => {
    const refresh = () => setMenu(getActiveCatalog());
    refresh();
    void hydrateCatalogFromServer(() => api.getMenu({ includeArchived: true }));
    return subscribeStore(refresh);
  }, []);
  // ?demo preloads the example order (for presentations / screenshots)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (new URLSearchParams(location.search).has("demo")) handleText(EXAMPLE); }, []);

  const handleText = async (text: string) => {
    if (!text.trim()) return;
    setHeard(text);
    setPending((count) => count + 1);
    const started = Date.now();
    try {
      const activeCatalog = getActiveCatalog();
      let result = parseOrderText(text, activeCatalog);
      let engine: "local" | "llm" | "local-fallback" = "local";
      let aiErr = "";
      // If local parser left unmatched words or the utterance contains self-correction/nuance, ask LLM in live mode.
      if ((result.unmatched.length > 0 || hasCorrectionOrNuance(text)) && API_MODE === "live") {
        try {
          const aiResult = await api.parseOrder(text, "kasir");
          if (hasCorrectionOrNuance(text) || aiResult.items.length > result.items.length || aiResult.unmatched.length < result.unmatched.length) {
            result = aiResult;
            engine = "llm";
          }
        } catch (cause) {
          engine = "local-fallback";
          aiErr = (cause as Error).message || "AI gagal";
        }
      }
      appendDevLog({
        stage: "ai",
        screen: "kasir",
        status: !result.items.length ? "error" : engine === "local-fallback" ? "fallback" : "ok",
        engine,
        latencyMs: Date.now() - started,
        transcript: text,
        aiResult: { kind: result.kind, items: result.items, unmatched: result.unmatched, total: result.total },
        error: aiErr || undefined,
        outcome: result.items.length ? `Masuk keranjang (${result.items.length} menu)` : "Tidak ada menu yang cocok",
      });
      setCart((c) => mergeItems(c, result.items));
      setUnmatched(result.unmatched);
      if (!result.items.length) toast.show("Menu belum ketemu, ketuk manual atau pakai + Item bebas");
      else toast.show(`Siap, ${result.items.length} menu masuk!`);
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

  const categories = useMemo(() => {
    const present = new Set(menu.map((m) => m.category));
    return (Object.keys(CATEGORY_LABEL) as MenuCategory[]).filter((cat) => present.has(cat));
  }, [menu]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menu.filter((m) => {
      if (activeCat !== "all" && m.category !== activeCat) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.aliases.some((a) => a.toLowerCase().includes(q));
    });
  }, [menu, activeCat, search]);

  const grouped = useMemo(() => {
    const g = new Map<string, MenuItem[]>();
    filteredMenu.forEach((m) => g.set(m.category, [...(g.get(m.category) ?? []), m]));
    return [...g.entries()];
  }, [filteredMenu]);

  const paidNumber = Number(cashPaid.replace(/\D/g, "")) || 0;
  const change = paidNumber > 0 ? paidNumber - total : null;

  const addCustomItem = (e: React.FormEvent) => {
    e.preventDefault();
    const name = customName.trim();
    const price = Number(customPrice.replace(/\D/g, ""));
    if (!name || !Number.isFinite(price) || price < 0) {
      toast.show("Isi nama item dan harga");
      return;
    }
    setCart((c) => [...c, { name, qty: 1, price }]);
    setCustomName("");
    setCustomPrice("");
    setAddingCustom(false);
    toast.show(`${name} ditambahkan`);
  };

  const checkout = async () => {
    setSaving(true);
    try {
      const activeCatalog = getActiveCatalog();
      const usesCatalog = cart.some((item) => Boolean(item.menuId));
      const saved = await api.createTransaction({
        type: "sale", at: new Date().toISOString(), items: cart, source: heard ? "voice" : "kasir",
        paymentMethod: pay, transcript: heard || undefined, reviewStatus: "confirmed",
        ...(usesCatalog && activeCatalog.length ? { catalog: activeCatalog } : {}),
      });
      toast.show(`Lunas ${rupiah(saved.total)}. Mantap, tercatat!`);
      setCart([]); setHeard(""); setUnmatched([]); setCashPaid(""); setAddingCustom(false); setSheet(false);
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
            <button className="btn btn-soft" type="submit" disabled={!typed.trim() || parsing}>Proses</button>
          </form>
          <button className="example-pill" type="button" onClick={() => handleText(EXAMPLE)}>
            Coba contoh: “Nasi 2, rendang 1, es teh 1”
          </button>
        </section>

        {menu.length > 6 && (
          <div className="stack" style={{ gap: 8 }}>
            <input
              className="field"
              type="search"
              placeholder="Cari menu cepat…"
              aria-label="Cari menu"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {categories.length > 1 && (
              <div className="chip-row" role="tablist" aria-label="Filter kategori menu">
                <button type="button" role="tab" aria-selected={activeCat === "all"} className={`chip ${activeCat === "all" ? "on" : ""}`} onClick={() => setActiveCat("all")}>Semua</button>
                {categories.map((cat) => (
                  <button key={cat} type="button" role="tab" aria-selected={activeCat === cat} className={`chip ${activeCat === cat ? "on" : ""}`} onClick={() => setActiveCat(cat)}>
                    {CATEGORY_LABEL[cat]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <section aria-label="Menu">
          {grouped.length === 0 && (
            <div className="card small muted" style={{ textAlign: "center" }}>
              Menu “{search}” tidak ketemu. Buka keranjang untuk tambah item bebas.
            </div>
          )}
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
      {count > 0 || sheet ? (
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
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-soft compact-btn" type="button" onClick={() => setAddingCustom((v) => !v)}>+ Item bebas</button>
                  {cart.length > 0 && <button className="btn btn-ghost compact-btn" type="button" onClick={() => { setCart([]); setHeard(""); setUnmatched([]); setCashPaid(""); setSheet(false); }}>Kosongkan</button>}
                </div>
              </div>
              {addingCustom && (
                <form className="card stack" style={{ padding: 12, gap: 8, background: "#fafafa" }} onSubmit={addCustomItem}>
                  <div className="row" style={{ gap: 8 }}>
                    <input className="field" placeholder="Nama item (mis. Sambal ekstra)" value={customName} onChange={(e) => setCustomName(e.target.value)} />
                    <input className="field" style={{ width: 110, flex: "none" }} inputMode="numeric" placeholder="Harga" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} />
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn btn-primary compact-btn" style={{ flex: 1 }} type="submit">Tambahkan</button>
                    <button className="btn btn-ghost compact-btn" type="button" onClick={() => setAddingCustom(false)}>Batal</button>
                  </div>
                </form>
              )}
              <OrderLines items={cart} onChange={setCart} />
              <div className="seg" role="radiogroup" aria-label="Metode bayar">
                {(["tunai", "qris"] as const).map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={pay === p} className={pay === p ? "on" : ""} style={{ flex: 1 }} onClick={() => setPay(p)}>
                    {p === "tunai" ? "Tunai" : "QRIS"}
                  </button>
                ))}
              </div>
              {pay === "tunai" && total > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <div className="row between small">
                    <span className="muted bold">Hitung kembalian (opsional)</span>
                    {change !== null && (
                      <strong style={{ color: change >= 0 ? "var(--green)" : "var(--amber)" }}>
                        {change >= 0 ? `Kembalian ${rupiah(change)}` : `Kurang ${rupiah(-change)}`}
                      </strong>
                    )}
                  </div>
                  <div className="chip-row">
                    {cashSuggestions(total).map((amt) => (
                      <button key={amt} type="button" className={`chip ${paidNumber === amt ? "on" : ""}`} onClick={() => setCashPaid(String(amt))}>
                        {amt === total ? "Uang pas" : rupiah(amt)}
                      </button>
                    ))}
                    <input
                      className="field"
                      style={{ width: 110, minHeight: 36, padding: "6px 10px", fontSize: 13 }}
                      inputMode="numeric"
                      placeholder="Nominal lain"
                      aria-label="Uang diterima"
                      value={cashPaid}
                      onChange={(e) => setCashPaid(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          <button className="btn btn-primary btn-block" disabled={!cart.length || saving || parsing} onClick={() => (sheet ? checkout() : setSheet(true))}>
            {saving ? "Menyimpan…" : sheet ? `Bayar ${rupiah(total)} · ${pay === "tunai" ? "Tunai" : "QRIS"}` : "Review & Bayar"}
          </button>
        </aside>
      ) : (
        <aside className="paybar paybar-mini" aria-label="Pesanan">
          <span className="small muted">Pilih menu atau ucapkan pesanan</span>
          <button type="button" className="btn btn-soft compact-btn" onClick={() => { setAddingCustom(true); setSheet(true); }}>
            + Item bebas
          </button>
        </aside>
      )}
      {toast.node}
    </div>
  );
}
