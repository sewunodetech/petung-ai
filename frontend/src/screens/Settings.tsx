"use client";

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, type MenuCategory, type MenuItem } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { CATEGORY_LABEL, MENU_PRESETS, type MenuPreset } from "@/lib/menu";
import { getCatalog, getStoreProfile, hydrateCatalogFromServer, newCatalogId, saveCatalog, saveStoreProfile, type StoreProfile } from "@/lib/store";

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
  const toast = useToast();

  useEffect(() => {
    setProfile(getStoreProfile());
    setCatalog(getCatalog());
    void hydrateCatalogFromServer(() => api.getMenu({ includeArchived: true })).then(() => {
      setCatalog(getCatalog());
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

  const openItem = (item?: MenuItem) => {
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

  if (!profile) return <div className="skeleton" aria-label="Memuat pengaturan" />;

  return (
    <div className="stack settings-page">
      <section className="card stack">
        <div>
          <div className="section-title">Profil & jam usaha</div>
          <p className="small muted">Jam ini menentukan tanggal usaha dan kapan draf Tutup Hari siap.</p>
        </div>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          if (!profile.name.trim()) return toast.show("Nama toko belum diisi");
          saveStoreProfile({ ...profile, name: profile.name.trim(), onboardingComplete: true });
          toast.show("Pengaturan toko tersimpan");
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
        <div className="row between">
          <div>
            <div className="section-title" style={{ margin: 0 }}>Katalog menu</div>
            <p className="small muted">{catalog.filter((item) => item.active !== false).length} aktif · otomatis sinkron ke kasir & suara{syncing ? " · menyinkronkan…" : ""}</p>
          </div>
          <button className="btn btn-soft compact-btn" type="button" onClick={() => openItem()}>+ Menu</button>
        </div>
        {catalog.length > 6 && (
          <input className="field" type="search" placeholder="Cari menu…" aria-label="Cari menu" value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        <div className="catalog-list">
          {visibleCatalog.map((item) => (
            <div className={`catalog-row ${item.active === false ? "is-archived" : ""}`} key={item.id}>
              <button className="catalog-main" type="button" onClick={() => openItem(item)} aria-label={`Ubah ${item.name}`}>
                <span className="bold">{item.name}</span>
                <span className="small muted">{CATEGORY_LABEL[item.category]} · {rupiah(item.price)}{item.active === false ? " · Diarsipkan" : ""}</span>
              </button>
              <button className="btn btn-ghost compact-btn" type="button" onClick={() => void toggleActive(item)}>{item.active === false ? "Aktifkan" : "Arsip"}</button>
            </div>
          ))}
        </div>
      </section>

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
