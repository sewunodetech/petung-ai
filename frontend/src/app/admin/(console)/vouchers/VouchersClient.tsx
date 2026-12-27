"use client";
import { useCallback, useEffect, useState } from "react";

type Voucher = {
  id: string; code: string; days: number; active: boolean; maxUses: number | null; usedCount: number;
  validFrom: string; validUntil: string; createdAt: string; updatedAt: string; updatedBy: string;
};
type Redemption = {
  id: string; voucherId: string; code: string; storeId: string; storeName: string; emailMasked: string; phoneMasked: string;
  redeemedAt: string; startsAt: string; endsAt: string; remainingDays: number; status: string; cancelReason: string;
};
type Referral = {
  id: string; referrerStoreName: string; referrerEmailMasked: string; referrerPhoneMasked: string;
  referredStoreName: string; referredEmailMasked: string; referredPhoneMasked: string;
  status: string; rewardDays: number; rewardEndsAt: string; rewardRemainingDays: number;
  createdAt: string; rewardedAt: string; cancelledAt: string; cancelReason: string;
};

const fmt = (iso: string) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
const dateInput = (iso: string) => iso ? new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 10) : "";
const STATUS_LABEL: Record<string, string> = { active: "Aktif", expired: "Habis", cancelled: "Dibatalkan", revoked: "Dicabut", pending: "Menunggu transaksi pertama", rewarded: "Hadiah masuk" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

const emptyVoucher = { code: "", days: 7, maxUses: "", validFrom: "", validUntil: "", active: true };

export function VouchersClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [rewardDays, setRewardDays] = useState(14);
  const [rewardOptions, setRewardOptions] = useState<number[]>([14, 30]);
  const [inviteDays, setInviteDays] = useState(7);
  const [createForm, setCreateForm] = useState(emptyVoucher);
  const [editId, setEditId] = useState("");
  const [editForm, setEditForm] = useState(emptyVoucher);
  const [cancelId, setCancelId] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [filterVoucher, setFilterVoucher] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [v, r] = await Promise.all([
        api<{ vouchers: Voucher[]; redemptions: Redemption[] }>("/api/admin/vouchers"),
        api<{ items: Referral[]; rewardDays: number; rewardOptions: number[]; inviteDays: number }>("/api/admin/referrals"),
      ]);
      setVouchers(v.vouchers);
      setRedemptions(v.redemptions);
      setReferrals(r.items);
      setRewardDays(r.rewardDays);
      setRewardOptions(r.rewardOptions);
      setInviteDays(r.inviteDays);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<void>, success: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(success); await load(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const payload = (form: typeof emptyVoucher) => ({
    code: form.code, days: Number(form.days), active: form.active,
    maxUses: form.maxUses === "" ? null : Number(form.maxUses),
    validFrom: form.validFrom, validUntil: form.validUntil,
  });

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/api/admin/vouchers", { method: "POST", body: JSON.stringify(payload(createForm)) });
      setCreateForm(emptyVoucher);
    }, "Voucher dibuat.");
  };

  const saveEdit = (id: string) => {
    void run(async () => {
      await api(`/api/admin/vouchers/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(payload(editForm)) });
      setEditId("");
    }, "Voucher diperbarui.");
  };

  const toggle = (v: Voucher) => {
    void run(async () => {
      await api(`/api/admin/vouchers/${encodeURIComponent(v.id)}`, { method: "PATCH", body: JSON.stringify({ active: !v.active }) });
    }, v.active ? "Voucher dimatikan." : "Voucher diaktifkan.");
  };

  const saveRewardDays = () => {
    void run(async () => {
      await api("/api/admin/referrals/settings", { method: "POST", body: JSON.stringify({ rewardDays }) });
    }, `Hadiah referral default disimpan (${rewardDays} hari). Hadiah yang sudah diberikan tidak berubah.`);
  };

  const cancelReferral = (id: string) => {
    if (!cancelReason.trim() || cancelReason.trim().length < 3) { setError("Alasan pembatalan wajib diisi (minimal 3 karakter)."); return; }
    if (!window.confirm("Batalkan referral ini dan tarik hadiahnya? Tindakan ini tercatat di log admin.")) return;
    void run(async () => {
      await api(`/api/admin/referrals/${encodeURIComponent(id)}/cancel`, { method: "POST", body: JSON.stringify({ reason: cancelReason.trim() }) });
      setCancelId(""); setCancelReason("");
    }, "Referral dibatalkan dan hadiah ditarik.");
  };

  const shownRedemptions = filterVoucher ? redemptions.filter((r) => r.voucherId === filterVoucher) : redemptions;

  return (
    <div className="adm-stack">
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      {loading && <p className="muted">Memuat…</p>}

      <section className="adm-card">
        <h2>Buat voucher</h2>
        <p className="sub">Kode disimpan di database (tidak ditulis mati di kode). Pencocokan tidak peka huruf besar/kecil dan spasi. Satu akun/toko hanya bisa memakai satu voucher.</p>
        <form className="adm-form" onSubmit={create}>
          <label>Kode<input required maxLength={64} placeholder="mis. PROMO7" value={createForm.code} onChange={(e) => setCreateForm({ ...createForm, code: e.target.value })} /></label>
          <label>Lama (hari)<input type="number" min={1} max={365} required value={createForm.days} onChange={(e) => setCreateForm({ ...createForm, days: Number(e.target.value) })} /></label>
          <label>Batas pemakaian (kosong = tanpa batas)<input type="number" min={1} placeholder="∞" value={createForm.maxUses} onChange={(e) => setCreateForm({ ...createForm, maxUses: e.target.value })} /></label>
          <label>Berlaku mulai<input type="date" value={createForm.validFrom} onChange={(e) => setCreateForm({ ...createForm, validFrom: e.target.value })} /></label>
          <label>Berlaku sampai<input type="date" value={createForm.validUntil} onChange={(e) => setCreateForm({ ...createForm, validUntil: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={createForm.active} onChange={(e) => setCreateForm({ ...createForm, active: e.target.checked })} />Aktif</label>
          <div><button disabled={busy} type="submit">Buat voucher</button></div>
        </form>
      </section>

      <section className="adm-card">
        <h2>Daftar voucher</h2>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Kode</th><th className="n">Hari</th><th>Status</th><th className="n">Terpakai</th><th>Mulai</th><th>Sampai</th><th>Aksi</th></tr></thead>
            <tbody>
              {vouchers.map((v) => (
                <tr key={v.id}>
                  <td className="mono"><b>{v.code}</b></td>
                  <td className="n">{v.days}</td>
                  <td><span className={`adm-badge ${v.active ? "ok" : "bad"}`}>{v.active ? "Aktif" : "Mati"}</span></td>
                  <td className="n">{v.usedCount}{v.maxUses !== null ? ` / ${v.maxUses}` : " / ∞"}</td>
                  <td className="small">{v.validFrom ? fmt(v.validFrom) : "–"}</td>
                  <td className="small">{v.validUntil ? fmt(v.validUntil) : "–"}</td>
                  <td>
                    <div className="adm-actions">
                      <button className="ghost sm" disabled={busy} onClick={() => { setEditId(v.id); setEditForm({ code: v.code, days: v.days, maxUses: v.maxUses === null ? "" : String(v.maxUses), validFrom: dateInput(v.validFrom), validUntil: dateInput(v.validUntil), active: v.active }); }}>Ubah</button>
                      <button className={`sm ${v.active ? "danger" : "ok"}`} disabled={busy} onClick={() => toggle(v)}>{v.active ? "Matikan" : "Aktifkan"}</button>
                    </div>
                    {editId === v.id && (
                      <div className="adm-card" style={{ marginTop: 8 }}>
                        <div className="adm-inline-edit">
                          <label>Kode<input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value })} /></label>
                          <label>Hari<input type="number" min={1} max={365} value={editForm.days} onChange={(e) => setEditForm({ ...editForm, days: Number(e.target.value) })} /></label>
                          <label>Batas<input type="number" min={1} value={editForm.maxUses} onChange={(e) => setEditForm({ ...editForm, maxUses: e.target.value })} /></label>
                          <label>Mulai<input type="date" value={editForm.validFrom} onChange={(e) => setEditForm({ ...editForm, validFrom: e.target.value })} /></label>
                          <label>Sampai<input type="date" value={editForm.validUntil} onChange={(e) => setEditForm({ ...editForm, validUntil: e.target.value })} /></label>
                          <div className="adm-actions"><button className="sm" disabled={busy} onClick={() => saveEdit(v.id)}>Simpan</button><button className="ghost sm" onClick={() => setEditId("")}>Batal</button></div>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!vouchers.length && !loading && <tr><td colSpan={7} className="muted">Belum ada voucher.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card">
        <div className="adm-actions" style={{ justifyContent: "space-between", marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Akun pemakai voucher</h2>
          <select aria-label="Filter voucher" value={filterVoucher} onChange={(e) => setFilterVoucher(e.target.value)}>
            <option value="">Semua voucher</option>
            {vouchers.map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}
          </select>
        </div>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Kode</th><th>Nama toko</th><th>Email</th><th>No. HP</th><th>Mulai</th><th>Habis</th><th className="n">Sisa hari</th><th>Status</th></tr></thead>
            <tbody>
              {shownRedemptions.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.code}</td>
                  <td><b>{r.storeName}</b></td>
                  <td className="mono small">{r.emailMasked || "–"}</td>
                  <td className="mono small">{r.phoneMasked || "–"}</td>
                  <td className="small">{fmt(r.startsAt)}</td>
                  <td className="small">{fmt(r.endsAt)}</td>
                  <td className="n">{r.status === "active" ? r.remainingDays : 0}</td>
                  <td><span className={`adm-badge ${r.status === "active" ? "ok" : r.status === "expired" ? "warn" : "bad"}`}>{STATUS_LABEL[r.status] ?? r.status}</span>{r.cancelReason && <div className="small muted">{r.cancelReason}</div>}</td>
                </tr>
              ))}
              {!shownRedemptions.length && !loading && <tr><td colSpan={8} className="muted">Belum ada akun yang memakai voucher ini.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-card">
        <h2>Pengaturan referral</h2>
        <p className="sub">Usaha baru yang daftar lewat link ajakan dapat {inviteDays} hari (tidak bisa digabung dengan kode voucher). Pengajak dapat hadiah setelah usaha baru mencatat transaksi pertama; sebelum itu statusnya menunggu. Hari gratis dari beberapa ajakan dijumlahkan ke masa akses yang masih berjalan.</p>
        <div className="adm-actions">
          <label className="small muted" htmlFor="rewardDays">Hadiah untuk pengajak</label>
          <select id="rewardDays" value={rewardDays} onChange={(e) => setRewardDays(Number(e.target.value))}>
            {rewardOptions.map((d) => <option key={d} value={d}>{d} hari</option>)}
          </select>
          <button disabled={busy} onClick={saveRewardDays}>Simpan pengaturan</button>
          <span className="small muted">Default 14 atau 30 hari; hadiah yang sudah diberikan tidak berubah.</span>
        </div>
      </section>

      <section className="adm-card">
        <h2>Daftar referral (siapa mengajak siapa)</h2>
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Pengajak</th><th>Diajak</th><th>Status</th><th className="n">Hadiah</th><th>Dibuat</th><th>Aksi</th></tr></thead>
            <tbody>
              {referrals.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.referrerStoreName}</b><div className="small mono muted">{r.referrerEmailMasked} {r.referrerPhoneMasked}</div></td>
                  <td><b>{r.referredStoreName}</b><div className="small mono muted">{r.referredEmailMasked} {r.referredPhoneMasked}</div></td>
                  <td>
                    <span className={`adm-badge ${r.status === "rewarded" ? "ok" : r.status === "pending" ? "warn" : "bad"}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                    {r.status === "rewarded" && <div className="small muted">+{r.rewardDays} hari · sisa {r.rewardRemainingDays} hari</div>}
                    {r.cancelReason && <div className="small muted">Alasan: {r.cancelReason}</div>}
                  </td>
                  <td className="n">{r.rewardDays ? `${r.rewardDays} hari` : "–"}</td>
                  <td className="small">{fmt(r.createdAt)}</td>
                  <td>
                    {r.status !== "cancelled" && (cancelId === r.id ? (
                      <div className="adm-stack">
                        <input aria-label="Alasan pembatalan" placeholder="Alasan pembatalan" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={300} />
                        <div className="adm-actions">
                          <button className="danger sm" disabled={busy} onClick={() => cancelReferral(r.id)}>Konfirmasi batal</button>
                          <button className="ghost sm" onClick={() => { setCancelId(""); setCancelReason(""); }}>Tutup</button>
                        </div>
                      </div>
                    ) : (
                      <button className="ghost sm" onClick={() => { setCancelId(r.id); setCancelReason(""); }}>Batalkan hadiah</button>
                    ))}
                  </td>
                </tr>
              ))}
              {!referrals.length && !loading && <tr><td colSpan={6} className="muted">Belum ada referral.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
