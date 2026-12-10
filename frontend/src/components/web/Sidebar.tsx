"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";
import { appUrl } from "@/lib/hosts";

const MENU: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Dashboard", icon: "grid" },
  { href: "/#ringkasan", label: "Ringkasan", icon: "list" },
  { href: "/#aktivitas", label: "Transaksi", icon: "receipt" },
  { href: "/#menu-teratas", label: "Menu", icon: "bowl" },
  { href: "/detail", label: "Analitik", icon: "chart" },
];

function useStoreName() {
  const [name, setName] = useState("Warung saya");
  useEffect(() => {
    try {
      const raw = localStorage.getItem("petung.store.profile.v1");
      const n = raw ? JSON.parse(raw).name : "";
      if (n) setName(n);
    } catch {}
  }, []);
  return name;
}

export function Sidebar() {
  const path = usePathname();
  const store = useStoreName();
  const [open, setOpen] = useState(false);
  // "/" on the dashboard host is served from /analitik internally
  const active = (href: string) => (href === "/" ? path === "/" || path === "/analitik" : href === path || `/analitik${href}` === path);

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
        <p className="wd-side-label">Toko</p>
        <label className="wd-select">
          <span className="wd-store-dot" aria-hidden>{store.slice(0, 1).toUpperCase()}</span>
          <select aria-label="Pilih toko" defaultValue="main"><option value="main">{store}</option></select>
          <Icon name="chevron" size={16} />
        </label>
        <p className="wd-side-label">Menu</p>
        <nav className="wd-nav">
          {MENU.map((m) => (
            <Link key={m.label} href={m.href} className={active(m.href) ? "on" : ""} onClick={() => setOpen(false)}>
              <Icon name={m.icon} />{m.label}
            </Link>
          ))}
        </nav>
        <hr />
        <p className="wd-side-label">Lainnya</p>
        <nav className="wd-nav">
          <a href={appUrl("/landing")}><Icon name="help" />Bantuan</a>
          <a href={appUrl("/settings")}><Icon name="gear" />Pengaturan</a>
        </nav>
        <div className="wd-user">
          <span className="wd-avatar" aria-hidden>{store.slice(0, 1).toUpperCase()}<i /></span>
          <div><b>{store}</b><small>Pemilik</small></div>
          <a href={appUrl("/")} aria-label="Buka aplikasi kasir" title="Buka aplikasi kasir"><Icon name="dots" size={18} /></a>
        </div>
      </div>
    </aside>
  );
}
