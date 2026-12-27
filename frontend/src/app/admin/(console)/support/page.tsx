import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { DataNote } from "../../ui";
import { SupportClient } from "./SupportClient";

export default async function SupportPage() {
  await requireSuperAndAudit("view.support_page");
  return (
    <>
      <h1>Bantuan</h1>
      <p className="sub">Laporan kendala dari pengguna. Pilih laporan untuk melihat detail, membalas, atau mengubah status.</p>
      <DataNote source="support_tickets, support_messages, stores, users" updatedAt={new Date().toISOString()} />
      <SupportClient />
    </>
  );
}
