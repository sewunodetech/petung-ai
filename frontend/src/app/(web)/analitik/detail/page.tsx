import { AnalyticsLazy } from "@/components/Lazy";

export const metadata = { title: "Analitik · Petung AI" };

export default function AnalitikDetailPage() {
  return (
    <>
      <header className="wd-card wd-head">
        <div><h1>Analitik</h1><p>Omzet, menu laris, jam ramai, dan cara bayar</p></div>
      </header>
      <AnalyticsLazy />
    </>
  );
}
