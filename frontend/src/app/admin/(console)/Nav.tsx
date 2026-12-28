"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const OPS = [
  ["/admin", "Ringkasan"], ["/admin/vouchers", "Voucher & Referral"], ["/admin/payments", "Pembayaran"], ["/admin/users", "Pengguna"], ["/admin/support", "Bantuan"],
] as const;
const DATA = [
  ["/admin/acquisition", "Akuisisi"], ["/admin/funnel", "Funnel"], ["/admin/features", "Pemakaian fitur"], ["/admin/retention", "Retensi kohort"],
  ["/admin/products", "Produk terlaris"], ["/admin/feedback", "Feedback & catatan"],
] as const;
const SUPER = [["/admin/access-log", "Log akses"]] as const;

export function Nav({ superAdmin, pendingPayments = 0 }: { superAdmin: boolean; pendingPayments?: number }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const on = (href: string) => (href === "/admin" ? path === href : path === href || path.startsWith(href + "/")) ? "on" : "";

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="adm-menu-toggle" aria-expanded={open} aria-controls="adm-nav-panel" onClick={() => setOpen((value) => !value)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
        {open ? "Tutup" : "Menu"}
      </button>
      <nav id="adm-nav-panel" className={`adm-nav-panel${open ? " open" : ""}`} aria-label="Menu admin">
        <div className="sep">Operasional</div>
        {OPS.map(([href, label]) => (
          <Link key={href} href={href} className={on(href)} onClick={close}>
            {label}
            {href === "/admin/payments" && pendingPayments > 0 && <span className="adm-nav-count" aria-label={`${pendingPayments} menunggu dicek`}>{pendingPayments}</span>}
          </Link>
        ))}
        <div className="sep">Data</div>
        {DATA.map(([href, label]) => <Link key={href} href={href} className={on(href)} onClick={close}>{label}</Link>)}
        <div className="sep">Sistem</div>
        {SUPER.map(([href, label]) => superAdmin
          ? <Link key={href} href={href} className={on(href)} onClick={close}>{label}</Link>
          : <span key={href} className="muted small" style={{ padding: "7px 10px" }}>{label} 🔒</span>)}
      </nav>
    </>
  );
}
