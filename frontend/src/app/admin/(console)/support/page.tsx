import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { SupportClient } from "./SupportClient";

export default async function SupportPage() {
  await requireSuperAndAudit("view.support_page");
  return (
    <>
      <h1>Support</h1>
      <p className="sub">Kendala yang dikirim pengguna dari aplikasi. Balas dan ubah status Baru → Diproses → Selesai. Email dan nomor ponsel disamarkan; semua balasan dan perubahan status tercatat di log admin.</p>
      <SupportClient />
    </>
  );
}
