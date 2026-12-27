import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAndAudit } from "@/lib/server/admin/guard";
import { getAccountAdmin } from "@/lib/server/growth/users";
import { DataNote } from "../../../ui";

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
const STATUS_LABEL: Record<string, string> = { exempt: "Akun lama (tidak dikunci)", active: "Aktif", expired: "Kedaluwarsa", none: "Belum ada akses" };

export default async function UserDetail({ params }: { params: Promise<{ id: string }> }) {
  const rawId = (await params).id;
  let id = rawId;
  try { id = decodeURIComponent(rawId); } catch {}
  await requireSuperAndAudit("view.user_detail", id);
  let account;
  try { account = await getAccountAdmin(id); } catch { notFound(); }
  return (
    <>
      <h1>{account.storeName}</h1>
      <p className="sub"><Link href="/admin/users">← Kembali ke Pengguna</Link></p>
      <DataNote source="data akun dan akses" updatedAt={new Date().toISOString()} />
      <div className="adm-card" style={{ marginBottom: 14 }}>
        <div className="adm-kv">
          <div><small>Pemilik</small>{account.displayName}</div>
          <div><small>Email</small><span className="mono">{account.emailMasked}</span></div>
          <div><small>No. HP</small><span className="mono">{account.phoneMasked || "–"}</span></div>
          <div><small>Status akses</small>{STATUS_LABEL[account.access.status] ?? account.access.status}</div>
          <div><small>Sisa hari</small>{account.access.status === "exempt" ? "∞" : account.access.remainingDays ?? 0}</div>
          <div><small>Berakhir</small>{fmt(account.access.endsAt)}</div>
        </div>
      </div>
      <div className="adm-card">
        <h2>Riwayat hak akses</h2>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Jenis</th><th className="n">Hari</th><th>Mulai</th><th>Berakhir</th><th>Status</th><th>Alasan batal</th></tr></thead>
            <tbody>
              {account.recentGrants.map((g) => (
                <tr key={g.id}><td>{g.kind}</td><td className="n">{g.days}</td><td className="small">{fmt(g.startsAt)}</td><td className="small">{fmt(g.endsAt)}</td><td>{g.status === "active" ? "Aktif" : "Dibatalkan"}</td><td className="small muted">{g.cancelReason || "–"}</td></tr>
              ))}
              {!account.recentGrants.length && <tr><td colSpan={6} className="muted">Belum ada riwayat hak akses.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
