import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { UsersClient } from "./UsersClient";

export default async function UsersPage() {
  await requireSuperAndAudit("view.users_page");
  return (
    <>
      <h1>Pengguna</h1>
      <p className="sub">Cari akun, lihat status akses, perpanjang atau cabut akses dengan konfirmasi dan alasan. Email dan nomor ponsel disamarkan; setiap aksi tercatat di log admin.</p>
      <UsersClient />
    </>
  );
}
