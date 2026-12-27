import "./admin.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sebut Internal", manifest: null, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function AdminRoot({ children }: { children: React.ReactNode }) {
  return <div className="adm">{children}</div>;
}
