"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, type MenuCategory, type MenuItem } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/menu";
import { rupiah } from "@/lib/format";
import { addDays, startOfDay } from "@/lib/analytics";
import { newCatalogId, saveCatalog } from "@/lib/store";
import { useWebData } from "@/lib/web-data";
import { Icon } from "@/components/web/icons";

const CATS = Object.keys(CATEGORY_LABEL) as MenuCategory[];
type Draft = { id: string; name: string; price: string; category: MenuCategory; aliases: string; active: boolean };

export default function MenuManager() {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<"" | MenuCategory>("");
  const [show, setShow] = useState<"active" | "all" | "archived">("active");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const { txs, isDemo, storeId } = useWebData();

  const load = () => {
    setLoadErr("");
    api.getMenu({ includeArchived: true })
      .then((l) => { const n = l.map((i) => ({ ...i, aliases: i.aliases ?? [], active: i.active !== false })); setItems(n); saveCatalog(n); })
      .catch((e: Error) => { setLoadErr(e.message); setItems((cur) => cur ?? []); });
  };
  useEffect(load, []);

  // sold qty in the last 30 days, by menu id
  const sold = useMemo(() => {
    const from = addDays(startOfDay(new Date()), -29).getTime();
    const m = new Map<string, number>();
    for (const t of txs) if (t.type === "sale" && Date.parse(t.at) >= from && t.reviewStatus !== "pending" && t.reviewStatus !== "discarded")
      for (const it of t.items) if (it.menuId) m.set(it.menuId, (m.get(it.menuId) ?? 0) + it.qty);
    return m;
  }, [txs]);

  const persist = async (next: MenuItem[], label: string) => {
    setBusy(true); setErr("");
    try {
      const saved = await api.saveMenu(next);
      const n = (saved?.length ? saved : next).map((i) => ({ ...i, aliases: i.aliases ?? [], active: i.active !== false }));
      setItems(n); saveCatalog(n); setMsg(label); return true;
    } catch (e) { setErr(`Gagal menyimpan ke server: ${(e as Error).message}`); return false; }
    finally { setBusy(false); }
  };

  const open = (it?: MenuItem) => {
    setErr(""); setConfirmDel(false);
    setDraft(it ? { id: it.id, name: it.name, price: String(it.price), category: it.category, aliases: it.aliases.filter((a) => a !== it.name.toLowerCase()).join(", "), active: it.active !== false }
      : { id: "", name: "", price: "", category: "lauk", aliases: "", active: true });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !items) return;
    const name = draft.name.trim();
    const price = Number(draft.price.replace(/\D/g, ""));
    if (!name || draft.price.trim() === "" || !Number.isFinite(price) || price < 0 || price > 1_000_000_000) { setErr("Isi nama menu dan harga yang valid (boleh Rp0)."); return; }
    const old = items.find((i) => i.id === draft.id);
    const item: MenuItem = {
      id: draft.id || newCatalogId(name), name, price, category: draft.category,
      aliases: Array.from(new Set([name.toLowerCase(), ...draft.aliases.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean)])).slice(0, 50),
      active: draft.active, archivedAt: draft.active ? undefined : old?.archivedAt ?? new Date().toISOString(),
    };
    if (!draft.id && items.some((i) => i.id === item.id)) item.id = `${item.id}-${Date.now().toString(36)}`;
    const next = draft.id ? items.map((i) => (i.id === draft.id ? item : i)) : [...items, item];
    if (await persist(next, draft.id ? `${name} diperbarui` : `${name} ditambahkan`)) setDraft(null);
  };

  const toggle = (it: MenuItem) => {
    const active = it.active === false;
    void persist(items!.map((i) => (i.id === it.id ? { ...i, active, archivedAt: active ? undefined : new Date().toISOString() } : i)), active ? `${it.name} aktif lagi` : `${it.name} diarsipkan`);
  };

  const remove = async () => {
    if (!draft || !items) return;
    const next = items.filter((i) => i.id !== draft.id);
    if (!next.length) { setErr("Sisakan minimal 1 menu."); return; }
    if (await persist(next, `${draft.name} dihapus`)) setDraft(null);
  };

  if (!items) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 400 }} />;
  const list = items
    .filter((i) => (show === "all" ? true : show === "active" ? i.active !== false : i.active === false))
    .filter((i) => !cat || i.category === cat)
    .filter((i) => !q || [i.name, ...i.aliases].join(" ").toLowerCase().includes(q.toLowerCase()));
  const activeCount = items.filter((i) => i.active !== false).length;

  return (
    <>
      <header className="wd-card wd-head">
        <div><h1>Menu</h1><p>{activeCount} menu aktif · tersinkron dengan aplikasi kasir</p></div>
        <button className="wd-btn primary" onClick={() => open()}><Icon name="plus" size={18} />Tambah menu</button>
      </header>
      {loadErr && <p className="wd-demo" role="alert">Gagal memuat menu dari server: {loadErr}. <button className="wd-link" onClick={load}>Coba lagi</button></p>}
      {storeId !== "default" && <p className="wd-demo" role="note"><b>Menu bersama</b> — sampai multi-warung lengkap, semua warung memakai katalog warung utama. Perubahan di sini berlaku untuk warung utama dan aplikasi kasir.</p>}
      {msg && <p className="wd-msg" role="status">{msg}</p>}

      <section className="wd-card wd-filters" aria-label="Filter menu">
        <label className="wd-search"><Icon name="search" size={18} /><input type="search" placeholder="Cari menu atau alias…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari menu" /></label>
        <select value={cat} onChange={(e) => setCat(e.target.value as MenuCategory | "")} aria-label="Kategori">
          <option value="">Semua kategori</option>{CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <div className="wd-seg-ctl" role="group" aria-label="Status menu">
          {(["active", "archived", "all"] as const).map((s) => <button key={s} className={show === s ? "on" : ""} aria-pressed={show === s} onClick={() => setShow(s)}>{s === "active" ? "Aktif" : s === "archived" ? "Diarsipkan" : "Semua"}</button>)}
        </div>
      </section>

      <section className="wd-card wd-table-card" aria-label="Daftar menu">
        <div className="wd-table-wrap">
          <table className="wd-table">
            <thead><tr><th>Menu</th><th>Kategori</th><th className="num">Harga</th><th className="num">Terjual 30 hr{isDemo ? "*" : ""}</th><th>Status</th><th className="num">Aksi</th></tr></thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id} className={i.active === false ? "muted" : ""} onClick={() => open(i)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(i)}>
                  <td><b>{i.name}</b>{i.aliases.length > 1 && <small className="wd-alias">{i.aliases.filter((a) => a !== i.name.toLowerCase()).slice(0, 3).join(", ")}</small>}</td>
                  <td>{CATEGORY_LABEL[i.category]}</td>
                  <td className="num">{rupiah(i.price)}</td>
                  <td className="num">{(sold.get(i.id) ?? 0).toLocaleString("id-ID")}</td>
                  <td><span className={`wd-status ${i.active === false ? "off" : "done"}`}>{i.active === false ? "Diarsipkan" : "Aktif"}</span></td>
                  <td className="num" onClick={(e) => e.stopPropagation()}>
                    <button className="wd-icon-btn sm" onClick={() => open(i)} aria-label={`Ubah ${i.name}`} title="Ubah"><Icon name="edit" size={17} /></button>
                    <button className="wd-btn ghost sm" disabled={busy} onClick={() => toggle(i)}>{i.active === false ? "Aktifkan" : "Arsipkan"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="wd-empty">Tidak ada menu yang cocok.</p>}
        </div>
        {isDemo && <p className="wd-pop-note">* Angka terjual dari data contoh. <Link href="/bantuan#data-contoh">Pelajari</Link></p>}
      </section>

      {draft && (
        <div className="wd-drawer-bg" onClick={() => setDraft(null)}>
          <form className="wd-card wd-drawer" role="dialog" aria-modal="true" aria-label={draft.id ? "Ubah menu" : "Tambah menu"} onClick={(e) => e.stopPropagation()} onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setDraft(null)}>
            <div className="wd-card-head"><h2>{draft.id ? "Ubah menu" : "Tambah menu"}</h2><button type="button" className="wd-icon-btn" onClick={() => setDraft(null)} aria-label="Tutup"><Icon name="close" /></button></div>
            <label className="wd-field"><span>Nama menu</span><input autoFocus required maxLength={200} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="wd-field"><span>Harga (Rp)</span><input inputMode="numeric" required value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/\D/g, "") })} /></label>
            <label className="wd-field"><span>Kategori</span><select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as MenuCategory })}>{CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>
            <label className="wd-field"><span>Alias ucapan (pisahkan koma)</span><input value={draft.aliases} placeholder="mis. rendang sapi, daging rendang" onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} /></label>
            <label className="wd-check"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />Aktif (tampil di kasir)</label>
            {err && <p className="wd-err" role="alert">{err}</p>}
            <div className="wd-actions">
              <button className="wd-btn primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
              {draft.id && (confirmDel
                ? <button type="button" className="wd-btn danger" disabled={busy} onClick={remove}>Ya, hapus menu</button>
                : <button type="button" className="wd-btn ghost danger-text" onClick={() => setConfirmDel(true)}><Icon name="trash" size={18} />Hapus</button>)}
            </div>
            {confirmDel && <p className="wd-pop-note">Transaksi lama tetap menyimpan nama & harganya. Pilih “Arsipkan” bila hanya ingin menyembunyikan.</p>}
          </form>
        </div>
      )}
    </>
  );
}
