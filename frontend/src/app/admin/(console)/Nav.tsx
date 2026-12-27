"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const OPS = [
  ["/admin", "Ringkasan"], ["/admin/vouchers", "Voucher & Referral"], ["/admin/users", "Pengguna"], ["/admin/support", "Support"],
] as const;
const DATA = [
  ["/admin/acquisition", "Akuisisi"], ["/admin/funnel", "Funnel"], ["/admin/features", "Pemakaian fitur"], ["/admin/retention", "Retensi kohort"],
  ["/admin/products", "Produk terlaris"], ["/admin/regions", "Wilayah"], ["/admin/errors", "Error & uptime"], ["/admin/feedback", "Feedback & catatan"],
] as const;
const SUPER = [["/admin/access-log", "Log akses"]] as const;

export function Nav({ superAdmin }: { superAdmin: boolean }) {
  const path = usePathname();
  const on = (href: string) => (href === "/admin" ? path === href : path === href || path.startsWith(href + "/")) ? "on" : "";
  return (
    <>
      <div className="sep">Operasional</div>
      {OPS.map(([href, label]) => <Link key={href} href={href} className={on(href)}>{label}</Link>)}
      <div className="sep">Data &amp; pengambilan data</div>
      {DATA.map(([href, label]) => <Link key={href} href={href} className={on(href)}>{label}</Link>)}
      <div className="sep">Sistem</div>
      {SUPER.map(([href, label]) => superAdmin
        ? <Link key={href} href={href} className={on(href)}>{label}</Link>
        : <span key={href} className="muted small" style={{ padding: "7px 10px" }}>{label} 🔒</span>)}
    </>
  );
}
