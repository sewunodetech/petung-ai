import "./web.css";
import { Sidebar } from "@/components/web/Sidebar";

/* Desktop-first web dashboard, separate from the PWA shell (no bottom nav, no service worker). */
export default function WebLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="wd">
      <Sidebar />
      <main className="wd-main">{children}</main>
    </div>
  );
}
