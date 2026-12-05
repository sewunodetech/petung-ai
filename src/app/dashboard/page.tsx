import { Header } from "@/components/Header";
import { DashboardLazy } from "@/components/Lazy";

export const metadata = { title: "Laporan · Petung AI" };

export default function DashboardPage() {
  return (
    <>
      <Header title="Laporan Warung" sub="Pendapatan, belanja modal, operasional, dan laba" />
      <DashboardLazy />
    </>
  );
}
