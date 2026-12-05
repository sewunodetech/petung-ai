import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { BottomNav } from "@/components/BottomNav";
import { SwRegister } from "@/components/SwRegister";
import { OnboardingGate } from "@/components/OnboardingGate";
import { CloseScheduler } from "@/components/CloseScheduler";

const font = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Petung AI · Pembukuan Warung",
  description: "Pembukuan suara untuk warung makan: kasir suara, catat penjualan, foto struk belanja.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Petung AI", statusBarStyle: "default" },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icon-192.png", sizes: "192x192", type: "image/png" }], apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#f04556",
  width: "device-width",
  initialScale: 1,
};

const launchStateScript = `(()=>{let state="first";try{const raw=localStorage.getItem("petung.store.profile.v1");if(raw&&JSON.parse(raw).onboardingComplete===true)state="configured"}catch{}document.documentElement.dataset.petungState=state})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: launchStateScript }} /></head>
      <body className={font.className}>
        <div className="app-frame">
          <main className="shell">{children}</main>
          <BottomNav />
        </div>
        <SwRegister />
        <CloseScheduler />
        <OnboardingGate />
      </body>
    </html>
  );
}
