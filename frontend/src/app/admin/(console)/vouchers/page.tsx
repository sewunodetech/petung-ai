import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { VouchersClient } from "./VouchersClient";

export default async function VouchersPage() {
  await requireSuperAndAudit("view.vouchers_page");
  return (
    <>
      <h1>Voucher &amp; Referral</h1>
      <p className="sub">Kelola voucher dan program ajakan. Semua perubahan tercatat di log admin.</p>
      <VouchersClient />
    </>
  );
}
