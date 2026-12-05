import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { BottomNav } from "@/components/BottomNav";
import { SwRegister } from "@/components/SwRegister";

const font = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Petung AI · Pembukuan Warung",
  description: "Pembukuan suara untuk warung makan: kasir suara, catat penjualan, foto struk belanja.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Petung AI", statusBarStyle: "default" },
  icons: { icon: "/icon.svg", apple: "/icon-192.png" },
};

export const viewport: Viewport = {
  themeColor: "#b4471f",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className={font.className}>
        <main className="shell">{children}</main>
        <BottomNav />
        <SwRegister />
      </body>
    </html>
  );
}
