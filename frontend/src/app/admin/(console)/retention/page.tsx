import { requireAdmin } from "@/lib/server/admin/guard";
import { retentionReal } from "@/lib/server/admin/real-metrics";
import { DataNote, dtLong } from "../../ui";

export default async function Retention() {
  await requireAdmin();
  const r = await retentionReal(Date.now(), 8);
  return (
    <>
      <h1>Retensi kohort</h1>
      <p className="sub">Akun dikelompokkan per minggu pendaftaran (mulai Senin, WIB). Sel = % akun kohort yang punya transaksi tercatat di minggu ke-N setelah daftar.</p>
      <DataNote source="users.created_at per minggu WIB, transactions (tanpa toko demo)" updatedAt={r.updatedAt} demoStores={r.demoStores} />
      <div className="adm-card">
        {r.cohorts.length === 0 ? <p className="muted" style={{ margin: 0 }}>Belum ada data.</p> : (
          <div className="adm-wrap">
            <table className="cohort">
              <thead><tr><th>Minggu daftar</th><th>Akun</th>{Array.from({ length: r.weeks }, (_, i) => <th key={i} style={{ textAlign: "center" }}>M{i}</th>)}</tr></thead>
              <tbody>
                {r.cohorts.map((c) => (
                  <tr key={c.weekStart}>
                    <td className="nowrap">{dtLong(`${c.weekStart}T00:00:00+07:00`).replace(/ WIB$/, "")}</td>
                    <td>{c.size}</td>
                    {c.cells.map((v, i) => (
                      <td key={i} style={{ background: v == null ? "transparent" : `rgba(240,69,86,${0.08 + v * 0.85})`, color: v != null && v > 0.5 ? "#fff" : undefined }}>{v == null ? "" : `${Math.round(v * 100)}%`}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>Hanya minggu yang sudah berjalan yang dihitung. Aktivitas = transaksi non-demo yang tercatat.</p>
      </div>
    </>
  );
}
