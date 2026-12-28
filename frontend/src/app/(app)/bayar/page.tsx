import { Header } from "@/components/Header";
import Pay from "@/screens/Pay";

export const metadata = { title: "Beli Paket · Sebut AI" };

export default function PayPage() {
  return (
    <>
      <Header title="Beli Paket" sub="Pembayaran QRIS manual, aktif setelah dicek admin" />
      <Pay />
    </>
  );
}
