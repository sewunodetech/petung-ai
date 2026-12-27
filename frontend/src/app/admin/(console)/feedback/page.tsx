import Link from "next/link";
import { requireAdmin, requireSuperAndAudit } from "@/lib/server/admin/guard";
import { feedbackNotes, npsByMonth, userList } from "@/lib/server/admin/metrics";
import { dt } from "../../ui";

export default async function Feedback({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await requireAdmin();
  const superAdmin = user.role === "super_admin";
  if (superAdmin) await requireSuperAndAudit("view.feedback_notes");
  const [nps, notes, accounts] = await Promise.all([npsByMonth(), feedbackNotes(superAdmin), superAdmin ? userList() : Promise.resolve([])]);
  const { error } = await searchParams;
  return (
    <>
      <h1>Feedback & catatan</h1>
      <p className="sub">NPS bulanan dan catatan tim.{superAdmin ? "" : " Identitas warung disembunyikan untuk analyst."}</p>
      <div className="adm-two">
        <div className="adm-card"><h2>NPS per bulan</h2>
          <table><thead><tr><th>Bulan</th><th className="n">Respons</th><th className="n">Promotor</th><th className="n">Detraktor</th><th className="n">NPS</th></tr></thead>
            <tbody>{nps.length ? nps.map((m) => <tr key={m.month}><td>{m.month}</td><td className="n">{m.total}</td><td className="n">{m.promoters}</td><td className="n">{m.detractors}</td><td className={`n ${m.nps >= 30 ? "up" : m.nps < 0 ? "down" : ""}`}><b>{m.nps}</b></td></tr>) : <tr><td colSpan={5} className="muted">Belum ada data.</td></tr>}</tbody></table>
        </div>
        <div className="adm-card"><h2>Tambah catatan</h2>
          <form method="post" action="/api/admin/feedback" className="adm-stack">
            <input type="hidden" name="back" value="/admin/feedback" />
            <div className="inline" style={{ display: "flex", gap: 8 }}>
              <select name="kind" defaultValue="note"><option value="note">Catatan</option><option value="nps">Skor NPS</option></select>
              <input name="score" type="number" min={0} max={10} placeholder="skor 0–10" style={{ width: 110 }} />
              {superAdmin && <select name="accountId" defaultValue=""><option value="">(umum, tanpa warung)</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.storeName || a.id}</option>)}</select>}
            </div>
            <textarea name="body" maxLength={2000} placeholder="Ringkasan percakapan, keluhan, atau ide fitur. Jangan tulis nomor HP/data pribadi." />
            <button type="submit">Simpan</button>
            {error && <p className="down small">Gagal menyimpan: periksa jenis, skor, dan isi catatan.</p>}
          </form>
        </div>
      </div>
      <div className="adm-card">
        <h2>Catatan & respons terbaru</h2>
        <table><thead><tr><th>Waktu</th><th>Jenis</th>{superAdmin && <th>Warung</th>}<th>Oleh</th><th>Isi</th></tr></thead>
          <tbody>{notes.length ? notes.map((n) => <tr key={n.id}><td className="nowrap">{dt(n.at)}</td><td>{n.kind === "nps" ? `NPS ${n.score}` : "catatan"}</td>{superAdmin && <td>{n.accountId ? <Link href={`/admin/users/${n.accountId}`}>{n.storeName || n.accountId}</Link> : <span className="muted">umum</span>}</td>}<td>{n.author}</td><td>{n.body || <span className="muted">–</span>}</td></tr>) : <tr><td colSpan={superAdmin ? 5 : 4} className="muted">Belum ada catatan.</td></tr>}</tbody></table>
      </div>
    </>
  );
}
