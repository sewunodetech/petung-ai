import Link from "next/link";
import "./web.css";
import { appUrl } from "@/lib/hosts";

/* Desktop-first web area, separate from the PWA shell (no bottom nav, not cached by the service worker). */
const sections = [
  ["ringkasan", "Ringkasan"], ["tren", "Tren omzet"], ["menu", "Menu terlaris"], ["jam", "Jam ramai"],
  ["bayar", "Cara bayar"], ["sumber", "Cara mencatat"], ["transaksi", "Transaksi"],
] as const;

export default function WebLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="web">
      <header className="web-top">
        <Link href="/" className="web-brand"><img src="/logo.svg" alt="" width={28} height={28} />Petung AI <span>Dashboard</span></Link>
        <a className="web-app" href={appUrl("/")}>Buka aplikasi kasir →</a>
      </header>
      <div className="web-body">
        <aside className="web-side" aria-label="Bagian dashboard">
          <p className="web-side-label">Analitik</p>
          <nav>{sections.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
        </aside>
        <main className="web-main">{children}</main>
      </div>
    </div>
  );
}
