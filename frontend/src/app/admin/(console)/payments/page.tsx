import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { DataNote } from "../../ui";
import { PaymentsClient } from "./PaymentsClient";

export default async function PaymentsPage() {
  await requireSuperAndAudit("view.payments_page");
  return (
    <>
      <h1>Pembayaran</h1>
      <p className="sub">Verifikasi bukti QRIS manual. Akun tidak aktif otomatis sebelum Anda menekan Aktifkan.</p>
      <DataNote source="data pembayaran QRIS dan akun" updatedAt={new Date().toISOString()} />
      <PaymentsClient />
    </>
  );
}
