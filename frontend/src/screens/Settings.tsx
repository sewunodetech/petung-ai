"use client";

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { AccessPanel } from "@/components/AccessPanel";
import { HelpPanel } from "@/components/HelpPanel";
import { api, type MenuCategory, type MenuItem } from "@/lib/api";
import { fetchAuthMe, logoutAndRedirect, type AuthState } from "@/lib/auth";
import { clearDevLogs, getDevLogs, isDevMode, setDevMode, subscribeDevLog, type DevLogEntry } from "@/lib/dev-log";
import { jam, rupiah } from "@/lib/format";
import { CATEGORY_LABEL, MENU_PRESETS, type MenuPreset } from "@/lib/menu";
import { getCatalog, getStoreProfile, hydrateCatalogFromServer, hydrateProfileFromServer, newCatalogId, profilePayload, saveCatalog, saveStoreProfile, type StoreProfile } from "@/lib/store";
import { ensureFeatureAccess } from "@/lib/voucher-gate";

const CATEGORIES = Object.keys(CATEGORY_LABEL) as MenuCategory[];
const EMPTY_ITEM: Omit<MenuItem, "id"> = { name: "", price: 0, category: "lauk", aliases: [], active: true };

export default function Settings() {
  const [profile, setProfile] = useState<StoreProfile | null>(null);
  const [catalog, setCatalog] = useState<MenuItem[]>([]);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [priceText, setPriceText] = useState("");
  const [aliasesText, setAliasesText] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [devMode, setDevModeState] = useState(false);
  const [devLogs, setDevLogs] = useState<DevLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<"all" | "issues" | "transcribe" | "ai">("all");
  const [auth, setAuth] = useState<AuthState | null>(null);
  const toast = useToast();

  useEffect(() => {
    setProfile(getStoreProfile());
    setCatalog(getCatalog());
    setDevModeState(isDevMode());
    setDevLogs(getDevLogs());
    void fetchAuthMe().then(setAuth);
    void hydrateCatalogFromServer(() => api.getMenu({ includeArchived: true })).then(() => {
      setCatalog(getCatalog());
    });
    void hydrateProfileFromServer(api.getProfile, api.saveProfile).then(() => setProfile(getStoreProfile()));
    return subscribeDevLog(() => {
      setDevModeState(isDevMode());
      setDevLogs(getDevLogs());
    });
  }, []);

  useEffect(() => {
    if (!editing) return;
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setEditing(null);
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editing]);

  const persistCatalog = async (next: MenuItem[], message: string) => {
    saveCatalog(next);
    setCatalog(next);
    setSyncing(true);
    try {
      await api.saveMenu(next);
      toast.show(message);
    } catch {
      toast.show(`${message} (tersimpan di perangkat, akan sinkron saat online)`);
    } finally {
      setSyncing(false);
    }
  };

  const openItem = async (item?: MenuItem) => {
    if (!(await ensureFeatureAccess())) return;
    const next = item ? { ...item, aliases: [...item.aliases] } : { ...EMPTY_ITEM, id: "" };
    setEditing(next);
    setPriceText(item ? String(item.price) : "");
    setAliasesText(item?.aliases.join(", ") ?? "");
    setError("");
  };

  const saveItem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const price = priceText.trim() === "" ? NaN : Number(priceText.replace(/\D/g, ""));
    if (!editing.name.trim() || !Number.isFinite(price) || price < 0) {
      setError("Isi nama menu dan harga yang valid (boleh Rp0 untuk gratis).");
      return;
    }
    const item: MenuItem = {
      ...editing,
      id: editing.id || newCatalogId(editing.name),
      name: editing.name.trim(),
      price,
      aliases: Array.from(new Set([editing.name.trim().toLowerCase(), ...aliasesText.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean)])),
      active: editing.active !== false,
    };
    const next = editing.id ? catalog.map((old) => old.id === editing.id ? item : old) : [...catalog, item];
    setEditing(null);
    await persistCatalog(next, editing.id ? "Menu diperbarui" : "Menu ditambahkan");
  };

  const deleteItem = async (item: MenuItem) => {
    const next = catalog.filter((old) => old.id !== item.id);
    if (!next.length) {
      setError("Sisakan minimal 1 menu di katalog.");
      return;
    }
    setEditing(null);
    await persistCatalog(next, `${item.name} dihapus`);
  };

  const toggleActive = async (item: MenuItem) => {
    const active = item.active === false;
    const next = catalog.map((old) => old.id === item.id ? { ...old, active, archivedAt: active ? undefined : new Date().toISOString() } : old);
    await persistCatalog(next, active ? `${item.name} aktif lagi` : `${item.name} diarsipkan`);
  };

  const applyPreset = async (preset: MenuPreset) => {
    const next = preset.items.map((item) => ({ ...item, aliases: [...item.aliases], active: true }));
    await persistCatalog(next, `Katalog diganti ke template ${preset.label}`);
  };

  const visibleCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter((item) => item.name.toLowerCase().includes(q) || item.aliases.some((a) => a.toLowerCase().includes(q)));
  }, [catalog, search]);

  const filteredLogs = useMemo(() => devLogs.filter((entry) => {
    if (logFilter === "issues") return entry.status === "error" || entry.status === "ignored" || entry.status === "dropped" || entry.status === "fallback";
    if (logFilter === "transcribe") return entry.stage === "transcribe";
    if (logFilter === "ai") return entry.stage === "ai";
    return true;
  }), [devLogs, logFilter]);

  const toggleDevMode = () => {
    const next = !devMode;
    setDevMode(next);
    setDevModeState(next);
    toast.show(next ? "Mode Pengembang aktif · log Transcribe & AI mulai direkam" : "Mode Pengembang dimatikan");
  };

  const copyDevLogs = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(filteredLogs, null, 2));
      toast.show(`${filteredLogs.length} entri log disalin (JSON)`);
    } catch {
      toast.show("Gagal menyalin log");
    }
  };

  if (!profile) return <div className="skeleton" aria-label="Memuat pengaturan" />;

  // Developer tools stay available locally but never render for shop owners in production builds.
  const showDevTools = process.env.NODE_ENV === "development";

  return (
    <div className="stack settings-page">
      {auth && (auth.authenticated || auth.authEnabled) && (
        <section className="card stack">
          <div className="row between" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 10, minWidth: 0 }}>
              {auth.user?.picture ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={auth.user.picture} alt="" width={38} height={38} referrerPolicy="no-referrer" style={{ borderRadius: "50%", flex: "none" }} />
              ) : (
                <span aria-hidden style={{ width: 38, height: 38, borderRadius: "50%", display: "grid", placeItems: "center", background: "var(--brand-soft, #eef2ff)", color: "var(--brand-text, #1d4ed8)", fontWeight: 700, flex: "none" }}>
                  {(auth.user?.name || auth.user?.email || "G").slice(0, 1).toUpperCase()}
                </span>
              )}
              <div style={{ minWidth: 0 }}>
                <div className="bold" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {auth.user ? (auth.user.name || auth.user.email) : "Belum login"}
                </div>
                <div className="small muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {auth.user ? auth.user.email : "Masuk dengan akun Google"}
                </div>
              </div>
            </div>
            {auth.authenticated ? (
              <button type="button" className="btn btn-ghost compact-btn" style={{ color: "var(--red)" }} onClick={() => void logoutAndRedirect("/login")}>
                Keluar
              </button>
            ) : (
              <a href="/login" className="btn btn-soft compact-btn">Masuk</a>
            )}
          </div>
        </section>
      )}
      <AccessPanel />
      <section className="card stack">
        <div>
          <div className="section-title">Profil & jam usaha</div>
          <p className="small muted">Jam ini menentukan tanggal usaha dan kapan draf Tutup Hari siap.</p>
        </div>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          if (!profile.name.trim()) return toast.show("Nama toko belum diisi");
          const next = {
            ...profile,
            name: profile.name.trim(),
            whatsappNumber: (profile.whatsappNumber ?? "").trim(),
            onboardingComplete: true,
          };
          saveStoreProfile(next);
          api.saveProfile(profilePayload(next))
            .then(() => toast.show("Pengaturan toko tersimpan"))
            .catch(() => toast.show("Tersimpan di perangkat, gagal sinkron ke server"));
        }}>
          <label className="field-label" htmlFor="settings-store-name">Nama toko</label>
          <input id="settings-store-name" className="field" type="text" autoComplete="organization" value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
          <div className="form-grid">
            <div>
              <label className="field-label" htmlFor="settings-open">Jam buka</label>
              <input id="settings-open" className="field" type="time" value={profile.openingTime} onChange={(event) => setProfile({ ...profile, openingTime: event.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor="settings-close">Jam tutup</label>
              <input id="settings-close" className="field" type="time" value={profile.closingTime} onChange={(event) => setProfile({ ...profile, closingTime: event.target.value })} />
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="settings-wa">Nomor WhatsApp laporan</label>
            <input
              id="settings-wa"
              className="field"
              type="tel"
              inputMode="tel"
              placeholder="081234567890"
              value={profile.whatsappNumber ?? ""}
              onChange={(event) => setProfile({ ...profile, whatsappNumber: event.target.value })}
            />
          </div>
          <button className="btn btn-primary btn-block" type="submit">Simpan profil</button>
        </form>
      </section>

      <section className="card stack">
        <div>
          <div className="section-title" style={{ margin: 0 }}>Template menu cepat</div>
          <p className="small muted">Sesuaikan katalog awal dengan jenis usaha Anda (1 ketuk, bisa diedit bebas).</p>
        </div>
        <div className="chip-row">
          {MENU_PRESETS.map((preset) => (
            <button key={preset.id} type="button" className="chip" disabled={syncing} onClick={() => void applyPreset(preset)}>
              {preset.label}
            </button>
          ))}
        </div>
      </section>

      <section className="card stack">
        <div className="row between catalog-head">
          <div>
            <div className="section-title" style={{ margin: 0 }}>Katalog menu</div>
            <p className="small muted">{catalog.filter((item) => item.active !== false).length} aktif · otomatis sinkron ke kasir & suara{syncing ? " · menyinkronkan…" : ""}</p>
          </div>
          <button className="btn btn-soft compact-btn catalog-add-btn" type="button" onClick={() => void openItem()}>+ Menu</button>
        </div>
        {catalog.length > 6 && (
          <input className="field" type="search" placeholder="Cari menu…" aria-label="Cari menu" value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        <div className="catalog-list">
          {visibleCatalog.map((item) => (
            <div className={`catalog-row ${item.active === false ? "is-archived" : ""}`} key={item.id}>
              <button className="catalog-main" type="button" onClick={() => void openItem(item)} aria-label={`Ubah ${item.name}`}>
                <span className="bold">{item.name}</span>
                <span className="small muted">{CATEGORY_LABEL[item.category]} · {rupiah(item.price)}{item.active === false ? " · Diarsipkan" : ""}</span>
              </button>
              <button className="btn btn-ghost compact-btn" type="button" onClick={() => void toggleActive(item)}>{item.active === false ? "Aktifkan" : "Arsip"}</button>
            </div>
          ))}
        </div>
      </section>

      <HelpPanel />

      {showDevTools && (
      <section id="dev-logs" className="card stack">
        <div className="row between">
          <div>
            <div className="section-title" style={{ margin: 0 }}>Mode Pengembang (Dev Mode)</div>
            <p className="small muted">Rekam hasil transcribe mentah, respons AI, dan alasan gagal/diabaikan (tersimpan lokal di perangkat).</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={devMode}
            aria-label="Aktifkan Mode Pengembang"
            className={`switch ${devMode ? "on" : ""}`}
            onClick={toggleDevMode}
          />
        </div>
        {devMode && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="chip-row">
              {([
                ["all", `Semua (${devLogs.length})`],
                ["issues", "Gagal / Diabaikan"],
                ["transcribe", "Transcribe"],
                ["ai", "AI / LLM"],
              ] as const).map(([key, label]) => (
                <button key={key} type="button" className={`chip ${logFilter === key ? "on" : ""}`} onClick={() => setLogFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn btn-soft compact-btn" style={{ flex: 1 }} disabled={!filteredLogs.length} onClick={() => void copyDevLogs()}>
                Salin log JSON
              </button>
              <button type="button" className="btn btn-ghost compact-btn" disabled={!devLogs.length} onClick={() => { clearDevLogs(); toast.show("Log dibersihkan"); }}>
                Bersihkan
              </button>
            </div>
            {filteredLogs.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>Belum ada log. Coba nyalakan mic di Catat atau Kasir untuk mulai merekam.</p>
            ) : (
              <div className="stack" style={{ maxHeight: 420, overflowY: "auto", gap: 8 }}>
                {filteredLogs.slice(0, 40).map((entry) => (
                  <article key={entry.id} style={{ border: "1px solid var(--line)", borderRadius: 14, padding: 10, display: "grid", gap: 4, background: "#fafafa" }}>
                    <div className="row between small">
                      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                        <span className={`tag ${entry.stage === "transcribe" ? "tag-modal" : "tag-ops"}`}>
                          {entry.stage === "transcribe" ? "STT" : `AI${entry.screen ? ` · ${entry.screen}` : ""}`}
                        </span>
                        <span className={`tag ${entry.status === "ok" ? "tag-sale" : entry.status === "error" ? "batch-status is-failed" : "tag-review"}`}>
                          {entry.status.toUpperCase()}
                        </span>
                        {entry.provider && <span className="muted">{entry.provider}</span>}
                        {entry.engine && <span className="muted">{entry.engine}</span>}
                      </div>
                      <span className="muted">{jam(entry.at)}{entry.latencyMs !== undefined ? ` · ${entry.latencyMs}ms` : ""}</span>
                    </div>
                    {entry.outcome && <div className="small bold">{entry.outcome}</div>}
                    {entry.transcript && <div className="small" style={{ fontFamily: "monospace", wordBreak: "break-word" }}>Teks: “{entry.transcript}”</div>}
                    {(entry.avgLogprob !== undefined || entry.noSpeechProb !== undefined || entry.droppedSegments) && (
                      <div className="small muted" style={{ fontFamily: "monospace" }}>
                        Akustik:
                        {entry.avgLogprob !== undefined ? ` logprob=${entry.avgLogprob}` : ""}
                        {entry.noSpeechProb !== undefined ? ` noSpeech=${entry.noSpeechProb}` : ""}
                        {entry.droppedSegments ? ` droppedSeg=${entry.droppedSegments}` : ""}
                        {entry.lowConfidence ? " [BERISIK]" : ""}
                      </div>
                    )}
                    {entry.droppedText && <div className="small warning-text" style={{ fontFamily: "monospace" }}>Dropped: “{entry.droppedText}”</div>}
                    {entry.aiResult && (
                      <div className="small muted" style={{ fontFamily: "monospace", wordBreak: "break-word" }}>
                        {entry.aiResult.summary ? `Summary: ${entry.aiResult.summary} | ` : ""}
                        Items: {entry.aiResult.items?.length ? entry.aiResult.items.map((i) => `${i.name}×${i.qty}`).join(", ") : "-"}
                        {entry.aiResult.unmatched?.length ? ` | Unmatched: ${entry.aiResult.unmatched.join(", ")}` : ""}
                        {entry.aiResult.paymentMethod ? ` | Bayar: ${entry.aiResult.paymentMethod}` : ""}
                        {entry.aiResult.duplicateOfId ? ` | DupOf: ${entry.aiResult.duplicateOfId}` : ""}
                      </div>
                    )}
                    {entry.error && <div className="field-error small">{entry.error}</div>}
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {editing && (
        <div className="sheet-layer" role="presentation">
          <section className="edit-sheet" role="dialog" aria-modal="true" aria-labelledby="menu-editor-title">
            <form className="stack" onSubmit={(e) => void saveItem(e)}>
              <div className="row between">
                <h2 id="menu-editor-title">{editing.id ? "Ubah menu" : "Tambah menu"}</h2>
                <button className="icon-btn" type="button" onClick={() => setEditing(null)} aria-label="Tutup editor">×</button>
              </div>
              <label className="field-label" htmlFor="menu-name">Nama menu</label>
              <input id="menu-name" className="field" type="text" autoComplete="off" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
              <label className="field-label" htmlFor="menu-price">Harga per porsi/unit</label>
              <input id="menu-price" className="field" type="text" inputMode="numeric" pattern="[0-9]*" placeholder="18000" value={priceText} onChange={(event) => setPriceText(event.target.value)} />
              <label className="field-label" htmlFor="menu-category">Kategori</label>
              <select id="menu-category" className="field" value={editing.category} onChange={(event) => setEditing({ ...editing, category: event.target.value as MenuCategory })}>
                {CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABEL[category]}</option>)}
              </select>
              <label className="field-label" htmlFor="menu-aliases">Alias ucapan (opsional)</label>
              <input id="menu-aliases" className="field" type="text" autoComplete="off" placeholder="randang, rendang sapi" value={aliasesText} onChange={(event) => setAliasesText(event.target.value)} />
              <p className="small muted">Pisahkan alias dengan koma agar suara lebih mudah dicocokkan.</p>
              {error && <p className="field-error" role="alert">{error}</p>}
              <button className="btn btn-primary btn-block" type="submit">Simpan menu</button>
              {editing.id && (
                <button className="btn btn-ghost btn-block" style={{ color: "var(--red)" }} type="button" onClick={() => void deleteItem(editing)}>Hapus menu</button>
              )}
            </form>
          </section>
        </div>
      )}
      {toast.node}
    </div>
  );
}
