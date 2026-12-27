import { requireAdmin } from "@/lib/server/admin/guard";
import { featureUsageReal } from "@/lib/server/admin/real-metrics";
import { DataNote, Meter, Trend, fmt, pct } from "../../ui";

export default async function Features() {
  await requireAdmin();
  const u = await featureUsageReal(Date.now(), 30);
  const max = Math.max(1, ...u.features.map((f) => f.uses));
  return (
    <>
      <h1>Pemakaian fitur</h1>
      <p className="sub">Transaksi 30 hari terakhir (hari WIB) menurut cara pencatatannya. Jangkauan dihitung dari {fmt(u.activeStores)} toko aktif.</p>
      <DataNote source="transactions.source (tanpa toko demo; klasifikasi dari cara pencatatan)" updatedAt={u.updatedAt} demoStores={u.demoStores} />
      {u.totalUses === 0 ? (
        <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Belum ada data.</p></div>
      ) : (
        <div className="adm-card">
          <div className="adm-wrap">
            <table>
              <thead><tr><th>Fitur</th><th className="n">Transaksi</th><th className="n">vs 30 hr sebelumnya</th><th className="n">Toko</th><th className="n">Jangkauan</th><th style={{ width: "28%" }} /></tr></thead>
              <tbody>
                {u.features.map((f) => (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    <td className="n">{fmt(f.uses)}</td>
                    <td className="n"><Trend value={f.trend} /></td>
                    <td className="n">{fmt(f.stores)}</td>
                    <td className="n">{pct(f.reach)}</td>
                    <td><Meter value={f.uses} max={max} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Suara = transaksi dari input suara (Kasir suara dan Catat belum bisa dipisah). Ketik / manual = input ketik atau biaya manual. Foto struk = transaksi dari foto nota. Tidak ada data klik layar.</p>
        </div>
      )}
    </>
  );
}
