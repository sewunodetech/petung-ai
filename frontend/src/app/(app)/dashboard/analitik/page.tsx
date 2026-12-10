import { Header } from "@/components/Header";
import { AnalyticsLazy } from "@/components/Lazy";

export const metadata = { title: "Analitik · Petung AI" };

export default function DashboardPage() {
  return (
    <div className="ana-page">
      <Header title="Analitik Warung" sub="Omzet, menu laris, jam ramai, dan cara bayar" />
      <AnalyticsLazy />
    </div>
  );
}
