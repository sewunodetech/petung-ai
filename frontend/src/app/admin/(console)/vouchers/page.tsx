import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { VouchersClient } from "./VouchersClient";

export default async function VouchersPage() {
  await requireSuperAndAudit("view.vouchers_page");
  return (
    <>
      <h1>Voucher &amp; Referral</h1>
      <p className="sub">Kelola kode voucher, daftar pemakai, pengaturan hadiah referral, dan daftar pengajak. Semua aksi tercatat di log admin.</p>
      <VouchersClient />
    </>
  );
}
