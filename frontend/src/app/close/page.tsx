import { Header } from "@/components/Header";
import CloseDay from "@/screens/CloseDay";

export const metadata = { title: "Tutup Hari · Petung AI" };

export default function CloseDayPage() {
  return (
    <>
      <Header title="Tutup Hari" sub="Review penjualan dan cocokkan stok fisik" />
      <CloseDay />
    </>
  );
}
