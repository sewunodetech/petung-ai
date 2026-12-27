"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * UX guard: accounts with no access yet are sent to the voucher page.
 * The real enforcement is server-side on every feature API.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [gate, setGate] = useState<"checking" | "ready" | "redirect">("checking");
  const firstCheck = useRef(true);

  useEffect(() => {
    let cancelled = false;
    if (firstCheck.current) {
      firstCheck.current = false;
      setGate("checking");
    }
    fetch("/api/v1/access", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const status = data?.access?.status;
        if (status === "none" && pathname !== "/settings") {
          setGate("redirect");
          router.replace("/voucher");
        } else {
          setGate("ready");
        }
      })
      .catch(() => { if (!cancelled) setGate("ready"); });
    return () => { cancelled = true; };
  }, [pathname, router]);

  if (gate !== "ready") {
    return (
      <div className="app-frame" style={{ visibility: "visible" }}>
        <main className="shell">
          <section className="card" role="status">{gate === "redirect" ? "Mengalihkan ke halaman voucher…" : "Memeriksa akses…"}</section>
        </main>
      </div>
    );
  }
  return <>{children}</>;
}
