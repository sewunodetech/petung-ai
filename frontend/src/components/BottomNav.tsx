"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/", label: "Kasir", d: "M4 6h16v12H4zM8 10h8M8 14h5" },
  { href: "/owner", label: "Catat", d: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4" },
  { href: "/struk", label: "Struk", d: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" },
  { href: "/dashboard", label: "Laporan", d: "M5 20V10M12 20V4M19 20v-7" },
  { href: "/dashboard/analitik", label: "Analitik", d: "M4 19h16M5 15l4-5 4 3 6-8" },
];

export function BottomNav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Menu utama">
      {items.map((it) => (
        <Link key={it.href} href={it.href} className={path === it.href ? "on" : ""}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={it.d} />
          </svg>
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
