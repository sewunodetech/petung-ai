"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";
import { usePopover } from "./usePopover";
import { appUrl } from "@/lib/hosts";
import { api } from "@/lib/api";
import { getStoreProfile, hydrateProfileFromServer, subscribeStore } from "@/lib/store";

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

function useStore() {
  const [p, setP] = useState({ name: "Warung saya", hours: "" });
  useEffect(() => {
    const refresh = () => { const s = getStoreProfile(); setP({ name: s.name || "Warung saya", hours: `${s.openingTime}–${s.closingTime}` }); };
    refresh();
    void hydrateProfileFromServer(api.getProfile, api.saveProfile);
    return subscribeStore(refresh);
  }, []);
  return p;
}

export function Sidebar() {
  const path = usePathname();
  const store = useStore();
  const [open, setOpen] = useState(false);
  const storeMenu = usePopover();
  const userMenu = usePopover();
  // pages on the dashboard host are served from /analitik/<slug> internally
  const active = (href: string) => (href === "/" ? path === "/" || path === "/analitik" : path === href || path === `/analitik${href}`);
  const close = () => { setOpen(false); storeMenu.setOpen(false); userMenu.setOpen(false); };
  const initial = store.name.slice(0, 1).toUpperCase();

  return (
    <aside className={`wd-card wd-side${open ? " open" : ""}`}>
      <div className="wd-brand">
        <img src="/icon.svg" alt="" width={40} height={40} />
        <b>Petung AI</b>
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
            <span className="wd-select-text"><b>{store.name}</b><small>Buka {store.hours}</small></span>
            <Icon name="chevron" size={16} />
          </button>
          {storeMenu.open && (
            <div className="wd-pop" role="menu">
              <p className="wd-pop-note">Satu toko terhubung ke akun ini.</p>
              <Link role="menuitem" href="/pengaturan" onClick={close}><Icon name="edit" size={18} />Ubah profil & jam toko</Link>
              <Link role="menuitem" href="/menu" onClick={close}><Icon name="bowl" size={18} />Kelola menu</Link>
              <a role="menuitem" href={appUrl("/kasir")}><Icon name="external" size={18} />Buka kasir di aplikasi</a>
            </div>
          )}
        </div>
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
          <span className="wd-avatar" aria-hidden>{initial}<i /></span>
          <div><b>{store.name}</b><small>Pemilik</small></div>
          <button aria-label="Menu akun" aria-haspopup="menu" aria-expanded={userMenu.open} onClick={userMenu.toggle}><Icon name="dots" size={18} /></button>
          {userMenu.open && (
            <div className="wd-pop up" role="menu">
              <p className="wd-pop-note">Belum ada akun login; dashboard ini membaca data warung yang sama dengan aplikasi.</p>
              <Link role="menuitem" href="/pengaturan" onClick={close}><Icon name="store" size={18} />Profil toko</Link>
              <a role="menuitem" href={appUrl("/")}><Icon name="external" size={18} />Buka aplikasi Petung</a>
              <a role="menuitem" href={appUrl("/landing")}><Icon name="home" size={18} />Halaman utama Petung</a>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
