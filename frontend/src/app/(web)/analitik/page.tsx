import { AnalyticsLazy } from "@/components/Lazy";

export const metadata = { title: "Analitik · Petung AI" };

export default function AnalitikPage() {
  return (
    <>
      <header className="web-head">
        <div>
          <h1>Analitik Warung</h1>
          <p className="muted">Omzet, menu laris, jam ramai, dan cara bayar</p>
        </div>
      </header>
      <AnalyticsLazy />
    </>
  );
}
