import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { DataNote } from "../../ui";
import { UsersClient } from "./UsersClient";

export default async function UsersPage() {
  await requireSuperAndAudit("view.users_page");
  return (
    <>
      <h1>Pengguna</h1>
      <p className="sub">Cari akun, lihat status akses, lalu perpanjang atau cabut dengan alasan. Email dan nomor ponsel disamarkan. Toko demo bisa ditandai agar tidak dihitung di analitik.</p>
      <DataNote source="data akun dan akses" updatedAt={new Date().toISOString()} />
      <UsersClient />
    </>
  );
}
