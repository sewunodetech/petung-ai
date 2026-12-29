"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";
import { usePopover } from "./usePopover";
import { appUrl, landingUrl } from "@/lib/hosts";
import { api } from "@/lib/api";
import { fetchAuthMe, logoutAndRedirect, type AuthState } from "@/lib/auth";
import { getStoreProfile, hydrateProfileFromServer, subscribeStore } from "@/lib/store";
import { DEFAULT_STORE_ID, type Store, type StoreInput } from "@/lib/api";
import { setActiveStoreId, useActiveStoreId } from "@/lib/active-store";
import { invalidateWebData } from "@/lib/web-data";

/** Hidden until migration stores_v1 runs (the DB cannot store other warung yet). Set to true to show "Tambah warung" again. */
const SHOW_ADD_WARUNG = false;

const MENU: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Dashboard", icon: "grid" },
  { href: "/ringkasan", label: "Ringkasan", icon: "list" },
  { href: "/transaksi", label: "Transaksi", icon: "receipt" },
  { href: "/menu", label: "Menu", icon: "bowl" },
  { href: "/detail", label: "Analitik", icon: "chart" },
];
const OTHER: { href: string; label: string; icon: IconName }[] = [
  { href: "/bantuan", label: "Bantuan", icon: "help" },
  { href: "/pengaturan", label: "Pengaturan", icon: "gear" },
];

export const STORES_CHANGED = "petung:stores-changed";

/** All warung plus the active one. The default warung follows the PWA store profile. */
function useStores() {
  const activeId = useActiveStoreId();
  const [stores, setStores] = useState<Store[]>([]);
  useEffect(() => {
    const load = () => api.listStores().then(setStores).catch(() => setStores([]));
    void hydrateProfileFromServer(api.getProfile, api.saveProfile).finally(load);
    const unsub = subscribeStore(load);
    window.addEventListener(STORES_CHANGED, load);
    return () => { unsub(); window.removeEventListener(STORES_CHANGED, load); };
  }, []);
  // fallback until the list loads; read the profile after mount so SSR and hydration match
  const [fallback, setFallback] = useState<Store>({ id: DEFAULT_STORE_ID, name: "Warung saya", city: "", openingTime: "07:00", closingTime: "21:00", createdAt: "" });
  useEffect(() => {
    const p = getStoreProfile();
    setFallback((f) => ({ ...f, name: p.name || f.name, openingTime: p.openingTime, closingTime: p.closingTime }));
  }, []);
  const list = stores.length ? stores : [fallback];
  const active = list.find((x) => x.id === activeId) ?? list[0];
  return { stores: list, active, ready: activeId !== null };
}

const sub = (s: Store) => [s.city, `${s.openingTime} sampai ${s.closingTime}`].filter(Boolean).join(" · ");
const initialOf = (name: string) => name.trim().slice(0, 1).toUpperCase() || "W";
const SEARCH_FROM = 4;

function NewStoreForm({ onClose, onCreated }: { onClose: () => void; onCreated: (s: Store) => void }) {
  const [f, setF] = useState<StoreInput>({ name: "", city: "", openingTime: "07:00", closingTime: "21:00" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setErr("Nama warung wajib diisi."); return; }
    setBusy(true); setErr("");
    try { onCreated(await api.createStore(f)); }
    catch (x) { setErr((x as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="wd-drawer-bg center" onClick={onClose}>
      <form className="wd-card wd-modal" role="dialog" aria-modal="true" aria-label="Tambah warung" onClick={(e) => e.stopPropagation()} onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <div className="wd-card-head"><h2>Tambah warung</h2><button type="button" className="wd-icon-btn" onClick={onClose} aria-label="Tutup"><Icon name="close" /></button></div>
        <label className="wd-field"><span>Nama warung</span><input autoFocus required maxLength={100} placeholder="mis. Warung Bu Tini" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="wd-field"><span>Kota (opsional)</span><input maxLength={80} placeholder="mis. Yogyakarta" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
        <div className="wd-row2">
          <label className="wd-field"><span>Jam buka</span><input type="time" required value={f.openingTime} onChange={(e) => setF({ ...f, openingTime: e.target.value })} /></label>
          <label className="wd-field"><span>Jam tutup</span><input type="time" required value={f.closingTime} onChange={(e) => setF({ ...f, closingTime: e.target.value })} /></label>
        </div>
        {err && <p className="wd-err" role="alert">{err}</p>}
        <div className="wd-actions"><button className="wd-btn primary" disabled={busy}>{busy ? "Menyimpan…" : "Buat warung"}</button><button type="button" className="wd-btn ghost" onClick={onClose}>Batal</button></div>
        <p className="wd-pop-note">Warung baru mulai kosong (dashboard menampilkan data contoh). Aplikasi kasir tetap mencatat ke warung utama sampai fitur multi-warung lengkap.</p>
      </form>
    </div>
  );
}

export function Sidebar() {
  const path = usePathname();
  const { stores, active: activeStore } = useStores();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const store = { name: activeStore.name };
  const shown = stores.filter((x) => !q || `${x.name} ${x.city}`.toLowerCase().includes(q.toLowerCase()));
  const pick = (id: string) => { setActiveStoreId(id); invalidateWebData(); setQ(""); close(); };
  const [open, setOpen] = useState(false);
  const [auth, setAuth] = useState<AuthState | null>(null);
  useEffect(() => { void fetchAuthMe().then(setAuth); }, []);
  const storeMenu = usePopover();
  const userMenu = usePopover();
  // pages on the dashboard host are served from /analitik/<slug> internally
  const active = (href: string) => (href === "/" ? path === "/" || path === "/analitik" : path === href || path === `/analitik${href}`);
  const close = () => { setOpen(false); storeMenu.setOpen(false); userMenu.setOpen(false); };
  const initial = initialOf(store.name);

  return (
    <aside className={`wd-card wd-side${open ? " open" : ""}`}>
      <div className="wd-brand">
        <img src="/icon.svg" alt="" width={40} height={40} />
        <b>Sebut AI</b>
        <button className="wd-burger" aria-label={open ? "Tutup menu" : "Buka menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "close" : "menu"} />
        </button>
      </div>
      <div className="wd-side-body">
        <div className="wd-side-scroll">
        <p className="wd-side-label">Toko</p>
        <div className="wd-pop-wrap" ref={storeMenu.ref}>
          <button className="wd-select" aria-haspopup="menu" aria-expanded={storeMenu.open} onClick={storeMenu.toggle}>
            <span className="wd-store-dot" aria-hidden>{initial}</span>
            <span className="wd-select-text"><b>{store.name}</b><small>{sub(activeStore)}</small></span>
            <Icon name="chevron" size={16} />
          </button>
          {storeMenu.open && (
            <div className="wd-pop wd-stores" role="listbox" aria-label="Pilih warung">
              {stores.length >= SEARCH_FROM && (
                <label className="wd-search sm"><Icon name="search" size={16} /><input autoFocus type="search" placeholder="Cari warung…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari warung" /></label>
              )}
              <div className="wd-stores-list">
                {shown.map((x) => (
                  <button key={x.id} role="option" aria-selected={x.id === activeStore.id} className={x.id === activeStore.id ? "on" : ""} onClick={() => pick(x.id)}>
                    <span className="wd-store-dot" aria-hidden>{initialOf(x.name)}</span>
                    <span className="wd-select-text"><b>{x.name}</b><small>{sub(x)}</small></span>
                    {x.id === activeStore.id && <Icon name="check" size={18} />}
                  </button>
                ))}
                {shown.length === 0 && <p className="wd-pop-note">Tidak ada warung “{q}”.</p>}
              </div>
              <hr />
              {SHOW_ADD_WARUNG && <button className="wd-pop-add" onClick={() => { setCreating(true); storeMenu.setOpen(false); }}><Icon name="plus" size={18} />Tambah warung</button>}
              <Link href="/pengaturan" onClick={close}><Icon name="edit" size={18} />Ubah profil warung ini</Link>
            </div>
          )}
        </div>
        {creating && <NewStoreForm onClose={() => setCreating(false)} onCreated={(x) => { setCreating(false); window.dispatchEvent(new Event(STORES_CHANGED)); pick(x.id); }} />}
        <p className="wd-side-label">Menu</p>
        <nav className="wd-nav">
          {MENU.map((m) => (
            <Link key={m.label} href={m.href} className={active(m.href) ? "on" : ""} aria-current={active(m.href) ? "page" : undefined} onClick={close}>
              <Icon name={m.icon} />{m.label}
            </Link>
          ))}
        </nav>
        <hr />
        <p className="wd-side-label">Lainnya</p>
        <nav className="wd-nav">
          {OTHER.map((m) => (
            <Link key={m.label} href={m.href} className={active(m.href) ? "on" : ""} aria-current={active(m.href) ? "page" : undefined} onClick={close}>
              <Icon name={m.icon} />{m.label}
            </Link>
          ))}
        </nav>
        </div>
        <div className="wd-user wd-pop-wrap" ref={userMenu.ref}>
          {auth?.user?.picture ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={auth.user.picture} alt="" width={36} height={36} referrerPolicy="no-referrer" style={{ borderRadius: "50%", flex: "none" }} />
          ) : (
            <span className="wd-avatar" aria-hidden>{initialOf(auth?.user?.name || store.name)}<i /></span>
          )}
          <div><b>{auth?.user?.name || store.name}</b><small>{auth?.user?.email || "Pemilik"}</small></div>
          <button aria-label="Menu akun" aria-haspopup="menu" aria-expanded={userMenu.open} onClick={userMenu.toggle}><Icon name="dots" size={18} /></button>
          {userMenu.open && (
            <div className="wd-pop up" role="menu">
              {!auth?.authenticated && (
                <p className="wd-pop-note">Login Google aktif otomatis setelah kredensial OAuth diset di server.</p>
              )}
              <Link role="menuitem" href="/pengaturan" onClick={close}><Icon name="store" size={18} />Profil toko</Link>
              <a role="menuitem" href={appUrl("/kasir")}><Icon name="external" size={18} />Buka aplikasi Sebut</a>
              <a role="menuitem" href={landingUrl("/")}><Icon name="home" size={18} />Halaman utama Sebut</a>
              {auth?.authenticated ? (
                <>
                  <hr />
                  <button type="button" role="menuitem" onClick={() => void logoutAndRedirect("/login")}><Icon name="close" size={18} />Keluar akun</button>
                </>
              ) : auth?.authEnabled ? (
                <>
                  <hr />
                  <Link role="menuitem" href="/login" onClick={close}><Icon name="check" size={18} />Masuk dengan Google</Link>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
