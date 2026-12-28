import { Header } from "@/components/Header";
import Pay from "@/screens/Pay";
import { isPaymentAdminReady } from "@/lib/server/growth/payments";

export const metadata = { title: "Paket Berbayar · Sebut AI" };
export const dynamic = "force-dynamic";

export default async function PayPage() {
  const open = await isPaymentAdminReady();
  return (
    <>
      <Header
        title={open ? "Beli Paket" : "Paket Berbayar"}
        sub={open ? "Pembayaran QRIS manual, aktif setelah dicek admin" : "Paket berbayar segera dibuka"}
      />
      <Pay />
    </>
  );
}
