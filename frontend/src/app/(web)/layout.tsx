import "./web.css";
import type { Metadata } from "next";
import { Sidebar } from "@/components/web/Sidebar";

/* The dashboard host is not a PWA (the proxy 404s the manifest there), so drop the root manifest link. */
export const metadata: Metadata = { manifest: null };

/* Desktop-first web dashboard, separate from the PWA shell (no bottom nav, no service worker). */
export default function WebLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="wd">
      <Sidebar />
      <main className="wd-main">{children}</main>
    </div>
  );
}
