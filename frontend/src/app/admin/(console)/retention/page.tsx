import { requireAdmin } from "@/lib/server/admin/guard";
import { retention } from "@/lib/server/admin/metrics";

export default async function Retention() {
  await requireAdmin();
  const r = await retention(10);
  return (
    <>
      <h1>Retensi kohort</h1>
      <p className="sub">Kohort per minggu daftar. Sel = % akun kohort yang punya event apa pun di minggu ke-N setelah daftar.</p>
      <div className="adm-card">
        <table className="cohort">
          <thead><tr><th>Minggu daftar</th><th>Akun</th>{Array.from({ length: r.weeks }, (_, i) => <th key={i} style={{ textAlign: "center" }}>M{i}</th>)}</tr></thead>
          <tbody>{r.cohorts.map((c) => (
            <tr key={c.label}><td>{c.label}</td><td>{c.size}</td>{c.cells.map((v, i) => (
              <td key={i} style={{ background: v == null ? "transparent" : `rgba(240,69,86,${0.08 + v * 0.85})`, color: v != null && v > 0.5 ? "#fff" : undefined }}>{v == null ? "" : `${Math.round(v * 100)}%`}</td>
            ))}</tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
