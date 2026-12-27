import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { UsersClient } from "./UsersClient";

export default async function UsersPage() {
  await requireSuperAndAudit("view.users_page");
  return (
    <>
      <h1>Pengguna</h1>
      <p className="sub">Cari akun, lihat status akses, lalu perpanjang atau cabut dengan alasan. Email dan nomor ponsel disamarkan.</p>
      <UsersClient />
    </>
  );
}
