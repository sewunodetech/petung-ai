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
const fmtShort = (iso: string) => iso ? new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }) : "–";
const dateInput = (iso: string) => iso ? new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 10) : "";
const REDEEM_STATUS_LABEL: Record<string, string> = { active: "Aktif", expired: "Habis", cancelled: "Dibatalkan", revoked: "Dicabut" };
const REFERRAL_STATUS_LABEL: Record<string, string> = { pending: "Menunggu pembelian pertama aktif", rewarded: "Hadiah masuk", cancelled: "Dibatalkan" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

type VoucherForm = { code: string; days: number; maxUses: string; validFrom: string; validUntil: string; active: boolean };
const emptyVoucher: VoucherForm = { code: "", days: 7, maxUses: "", validFrom: "", validUntil: "", active: true };

function VoucherFields({ form, setForm, prefix }: { form: VoucherForm; setForm: (next: VoucherForm) => void; prefix: string }) {
  return (
    <>
      <label htmlFor={`${prefix}-code`}>Kode<input id={`${prefix}-code`} required maxLength={64} placeholder="mis. PROMO7" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
      <label htmlFor={`${prefix}-days`}>Lama (hari)<input id={`${prefix}-days`} type="number" min={1} max={365} required value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} /></label>
      <label htmlFor={`${prefix}-max`}>Kuota<input id={`${prefix}-max`} type="number" min={1} placeholder="Tanpa batas" value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} /></label>
      <label htmlFor={`${prefix}-from`}>Mulai<input id={`${prefix}-from`} type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></label>
      <label htmlFor={`${prefix}-until`}>Sampai<input id={`${prefix}-until`} type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></label>
      <label className="check" htmlFor={`${prefix}-active`}><input id={`${prefix}-active`} type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Aktif</label>
    </>
  );
}

export function VouchersClient() {
  const [tab, setTab] = useState<"voucher" | "referral">("voucher");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [rewardDays, setRewardDays] = useState(28);
  const [rewardOptions, setRewardOptions] = useState<number[]>([14, 28, 30]);
  const [createForm, setCreateForm] = useState<VoucherForm>(emptyVoucher);
  const [editId, setEditId] = useState("");
  const [editForm, setEditForm] = useState<VoucherForm>(emptyVoucher);
  const [cancelId, setCancelId] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [filterVoucher, setFilterVoucher] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [v, r] = await Promise.all([
        api<{ vouchers: Voucher[]; redemptions: Redemption[] }>("/api/admin/vouchers"),
        api<{ items: Referral[]; rewardDays: number; rewardOptions: number[] }>("/api/admin/referrals"),
      ]);
      setVouchers(v.vouchers);
      setRedemptions(v.redemptions);
      setReferrals(r.items);
      setRewardDays(r.rewardDays);
      setRewardOptions(r.rewardOptions);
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

  const payload = (form: VoucherForm) => ({
    code: form.code, days: Number(form.days), active: form.active,
    maxUses: form.maxUses === "" ? null : Number(form.maxUses),
    validFrom: form.validFrom, validUntil: form.validUntil,
  });

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/api/admin/vouchers", { method: "POST", body: JSON.stringify(payload(createForm)) });
      setCreateForm(emptyVoucher);
    }, "Voucher berhasil dibuat.");
  };

  const startEdit = (v: Voucher) => {
    setEditId(v.id);
    setEditForm({ code: v.code, days: v.days, maxUses: v.maxUses === null ? "" : String(v.maxUses), validFrom: dateInput(v.validFrom), validUntil: dateInput(v.validUntil), active: v.active });
  };

  const saveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = editId;
    void run(async () => {
      await api(`/api/admin/vouchers/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(payload(editForm)) });
      setEditId("");
    }, "Voucher berhasil diperbarui.");
  };

  const toggle = (v: Voucher) => {
    void run(async () => {
      await api(`/api/admin/vouchers/${encodeURIComponent(v.id)}`, { method: "PATCH", body: JSON.stringify({ active: !v.active }) });
      if (editId === v.id) setEditId("");
    }, v.active ? "Voucher dimatikan." : "Voucher diaktifkan.");
  };

  const saveRewardDays = () => {
    void run(async () => {
      await api("/api/admin/referrals/settings", { method: "POST", body: JSON.stringify({ rewardDays }) });
    }, `Hadiah referral disimpan (${rewardDays} hari).`);
  };

  const cancelReferral = () => {
    if (!cancelReason.trim() || cancelReason.trim().length < 3) { setError("Alasan pembatalan wajib diisi (minimal 3 karakter)."); return; }
    const target = referrals.find((r) => r.id === cancelId);
    if (!window.confirm(`Batalkan ${target?.status === "pending" ? "ajakan" : "hadiah"} ini? Tindakan ini tercatat di log admin.`)) return;
    const id = cancelId;
    void run(async () => {
      await api(`/api/admin/referrals/${encodeURIComponent(id)}/cancel`, { method: "POST", body: JSON.stringify({ reason: cancelReason.trim() }) });
      setCancelId(""); setCancelReason("");
    }, "Referral dibatalkan dan hadiahnya ditarik.");
  };

  const shownRedemptions = filterVoucher ? redemptions.filter((r) => r.voucherId === filterVoucher) : redemptions;
  const editing = vouchers.find((v) => v.id === editId) ?? null;
  const cancelTarget = referrals.find((r) => r.id === cancelId) ?? null;

  return (
    <div className="adm-stack">
      <div className="adm-tabs" role="tablist" aria-label="Voucher dan Referral">
        <button type="button" role="tab" aria-selected={tab === "voucher"} className={tab === "voucher" ? "on" : ""} onClick={() => setTab("voucher")}>Voucher</button>
        <button type="button" role="tab" aria-selected={tab === "referral"} className={tab === "referral" ? "on" : ""} onClick={() => setTab("referral")}>Referral</button>
      </div>
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      {loading && <p className="muted">Memuat…</p>}

      {tab === "voucher" && (
        <div className="adm-stack" role="tabpanel">
          <section className="adm-card">
            <h2>Buat voucher</h2>
            <p className="small muted" style={{ margin: "-4px 0 14px" }}>Satu akun atau toko hanya bisa memakai satu kode voucher.</p>
            <form className="adm-form voucher-form" onSubmit={create}>
              <VoucherFields form={createForm} setForm={setCreateForm} prefix="new" />
              <div className="voucher-form-action"><button disabled={busy} type="submit">Buat voucher</button></div>
            </form>
          </section>

          <section className="adm-card">
            <h2>Daftar voucher</h2>
            <div className="adm-wrap adm-desktop-table">
              <table>
                <thead><tr><th>Kode</th><th className="n">Hari</th><th>Status</th><th className="n">Terpakai</th><th>Mulai</th><th>Sampai</th><th>Aksi</th></tr></thead>
                <tbody>
                  {vouchers.map((v) => (
                    <tr key={v.id}>
                      <td data-label="Kode"><b>{v.code}</b></td>
                      <td className="n" data-label="Hari">{v.days}</td>
                      <td data-label="Status"><span className={`adm-badge ${v.active ? "ok" : "bad"}`}>{v.active ? "Aktif" : "Mati"}</span></td>
                      <td className="n" data-label="Terpakai">{v.usedCount}{v.maxUses !== null ? ` / ${v.maxUses}` : " / ∞"}</td>
                      <td className="nowrap" data-label="Mulai">{v.validFrom ? fmt(v.validFrom) : "–"}</td>
                      <td className="nowrap" data-label="Sampai">{v.validUntil ? fmt(v.validUntil) : "–"}</td>
                      <td data-label="Aksi">
                        <div className="adm-actions">
                          <button type="button" className="ghost sm" disabled={busy} onClick={() => startEdit(v)}>Ubah</button>
                          <button type="button" className={`sm ${v.active ? "outline-danger" : "outline-ok"}`} disabled={busy} onClick={() => toggle(v)}>{v.active ? "Matikan" : "Aktifkan"}</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!vouchers.length && !loading && <tr><td colSpan={7} data-label="" className="adm-table-empty">Belum ada voucher.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="adm-mobile-cards" aria-label="Daftar voucher">
              {vouchers.map((v) => (
                <div key={`m-${v.id}`} className="adm-mcard">
                  <div className="adm-mcard-top">
                    <span className="adm-mcard-title">{v.code}</span>
                    <span className={`adm-badge ${v.active ? "ok" : "bad"}`}>{v.active ? "Aktif" : "Mati"}</span>
                  </div>
                  <div className="adm-mcard-sub">{v.days} hari · terpakai {v.usedCount}{v.maxUses !== null ? ` / ${v.maxUses}` : " / ∞"}</div>
                  <div className="adm-mcard-line">{v.validFrom || v.validUntil ? `${v.validFrom ? `Mulai ${fmtShort(v.validFrom)}` : "Mulai bebas"} · ${v.validUntil ? `sampai ${fmtShort(v.validUntil)}` : "tanpa batas akhir"}` : "Tanpa batas tanggal"}</div>
                  <div className="adm-mcard-actions">
                    <button type="button" className="ghost sm" disabled={busy} onClick={() => startEdit(v)}>Ubah</button>
                    <button type="button" className={`sm ${v.active ? "outline-danger" : "outline-ok"}`} disabled={busy} onClick={() => toggle(v)}>{v.active ? "Matikan" : "Aktifkan"}</button>
                  </div>
                </div>
              ))}
              {!vouchers.length && !loading && <div className="adm-mcard adm-mcard-empty">Belum ada voucher.</div>}
            </div>
            {editing && (
              <div className="adm-edit-panel">
                <h2>Ubah voucher {editing.code}</h2>
                <form className="adm-form voucher-form" onSubmit={saveEdit}>
                  <VoucherFields form={editForm} setForm={setEditForm} prefix="edit" />
                  <div className="voucher-form-action adm-actions">
                    <button disabled={busy} type="submit">Simpan</button>
                    <button type="button" className="ghost" onClick={() => setEditId("")}>Batal</button>
                  </div>
                </form>
              </div>
            )}
          </section>

          <section className="adm-card">
            <div className="adm-actions" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>Akun pemakai voucher</h2>
              <select aria-label="Filter voucher" value={filterVoucher} onChange={(e) => setFilterVoucher(e.target.value)}>
                <option value="">Semua voucher</option>
                {vouchers.map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}
              </select>
            </div>
            <div className="adm-wrap adm-desktop-table">
              <table>
                <thead><tr><th>Kode</th><th>Nama toko</th><th>Email</th><th>No. HP</th><th>Mulai</th><th>Habis</th><th className="n">Sisa hari</th><th>Status</th></tr></thead>
                <tbody>
                  {shownRedemptions.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Kode">{r.code}</td>
                      <td data-label="Nama toko"><b>{r.storeName}</b></td>
                      <td data-label="Email">{r.emailMasked || "–"}</td>
                      <td className="nowrap" data-label="No. HP">{r.phoneMasked || "–"}</td>
                      <td className="nowrap" data-label="Mulai">{fmt(r.startsAt)}</td>
                      <td className="nowrap" data-label="Habis">{fmt(r.endsAt)}</td>
                      <td className="n" data-label="Sisa hari">{r.status === "active" ? r.remainingDays : 0}</td>
                      <td className="nowrap" data-label="Status"><span className={`adm-badge ${r.status === "active" ? "ok" : r.status === "expired" ? "warn" : "bad"}`}>{REDEEM_STATUS_LABEL[r.status] ?? r.status}</span>{r.cancelReason && <div className="small muted">{r.cancelReason}</div>}</td>
                    </tr>
                  ))}
                  {!shownRedemptions.length && !loading && <tr><td colSpan={8} data-label="" className="adm-table-empty">Belum ada akun yang memakai voucher ini.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="adm-mobile-cards" aria-label="Akun pemakai voucher">
              {shownRedemptions.map((r) => (
                <div key={`m-${r.id}`} className="adm-mcard">
                  <div className="adm-mcard-top">
                    <span className="adm-mcard-title">{r.storeName}</span>
                    <span className={`adm-badge ${r.status === "active" ? "ok" : r.status === "expired" ? "warn" : "bad"}`}>{REDEEM_STATUS_LABEL[r.status] ?? r.status}</span>
                  </div>
                  <div className="adm-mcard-sub">{[r.emailMasked, r.phoneMasked].filter(Boolean).join(" · ") || "–"}</div>
                  <div className="adm-mcard-line">Kode {r.code} · sisa {r.status === "active" ? r.remainingDays : 0} hari</div>
                  <div className="adm-mcard-line">Mulai {fmtShort(r.startsAt)} · habis {fmtShort(r.endsAt)}</div>
                  {r.cancelReason && <div className="adm-mcard-reason">{r.cancelReason}</div>}
                </div>
              ))}
              {!shownRedemptions.length && !loading && <div className="adm-mcard adm-mcard-empty">Belum ada akun yang memakai voucher ini.</div>}
            </div>
          </section>
        </div>
      )}

      {tab === "referral" && (
        <div className="adm-stack" role="tabpanel">
          <section className="adm-card">
            <h2>Pengaturan hadiah referral</h2>
            <p className="small muted" style={{ margin: "-4px 0 14px" }}>
              Tautan ajakan mencatat usaha baru yang mendaftar. Akun yang diajak tetap memakai kode voucher untuk uji coba (lama hari mengikuti data voucher). Pengajak mendapat hadiah {rewardDays} hari saat akun yang diajak membeli Paket 1 dan pembayarannya diaktifkan admin di menu Pembayaran. Hadiah berlaku sekali per teman yang diajak pada pembelian pertamanya dan ditambahkan ke sisa akses pengajak. Pembayaran ditolak atau referral dibatalkan tidak memberi hadiah.
            </p>
            <div className="adm-actions">
              <label className="small muted" htmlFor="rewardDays">Hadiah untuk pengajak</label>
              <select id="rewardDays" value={rewardDays} onChange={(e) => setRewardDays(Number(e.target.value))}>
                {rewardOptions.map((d) => <option key={d} value={d}>{d} hari</option>)}
              </select>
              <button type="button" disabled={busy} onClick={saveRewardDays}>Simpan</button>
              <span className="adm-badge warn">Aktif: {rewardDays} hari</span>
            </div>
            <p className="small muted" style={{ margin: "8px 0 0" }}>Pilihan 14, 28, atau 30 hari. Perubahan hanya berlaku untuk hadiah baru; hadiah yang sudah diberikan tidak berubah dan tetap memakai nilai saat diberikan.</p>
          </section>

          <section className="adm-card">
            <h2>Daftar referral</h2>
            <div className="adm-wrap adm-desktop-table">
              <table>
                <thead><tr><th>Pengajak</th><th>Diajak</th><th>Status</th><th className="n">Hadiah</th><th>Dibuat</th><th>Aksi</th></tr></thead>
                <tbody>
                  {referrals.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Pengajak"><b>{r.referrerStoreName}</b><div className="small muted">{r.referrerEmailMasked} · {r.referrerPhoneMasked}</div></td>
                      <td data-label="Diajak"><b>{r.referredStoreName}</b><div className="small muted">{r.referredEmailMasked} · {r.referredPhoneMasked}</div></td>
                      <td data-label="Status">
                        <span className={`adm-badge ${r.status === "rewarded" ? "ok" : r.status === "pending" ? "warn" : "bad"}`}>{REFERRAL_STATUS_LABEL[r.status] ?? r.status}</span>
                        {r.status === "rewarded" && <div className="small muted" style={{ marginTop: 4 }}>+{r.rewardDays} hari · sisa {r.rewardRemainingDays} hari</div>}
                        {r.cancelReason && <div className="small muted" style={{ marginTop: 4 }}>Alasan: {r.cancelReason}</div>}
                      </td>
                      <td className="n nowrap" data-label="Hadiah">{r.rewardDays ? `${r.rewardDays} hari` : "-"}</td>
                      <td className="nowrap" data-label="Dibuat">{fmt(r.createdAt)}</td>
                      <td data-label="Aksi">
                        {r.status !== "cancelled" && (
                          <button type="button" className="ghost sm" onClick={() => { setCancelId(r.id); setCancelReason(""); }}>{r.status === "pending" ? "Batalkan ajakan" : "Batalkan hadiah"}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!referrals.length && !loading && <tr><td colSpan={6} data-label="" className="adm-table-empty">Belum ada referral.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="adm-mobile-cards" aria-label="Daftar referral">
              {referrals.map((r) => (
                <div key={`m-${r.id}`} className="adm-mcard">
                  <div className="adm-mcard-top">
                    <span className="adm-mcard-title">{r.referrerStoreName} → {r.referredStoreName}</span>
                    <span className={`adm-badge ${r.status === "rewarded" ? "ok" : r.status === "pending" ? "warn" : "bad"}`}>{REFERRAL_STATUS_LABEL[r.status] ?? r.status}</span>
                  </div>
                  <div className="adm-mcard-sub">Pengajak: {r.referrerEmailMasked} · {r.referrerPhoneMasked}</div>
                  <div className="adm-mcard-sub">Diajak: {r.referredEmailMasked} · {r.referredPhoneMasked}</div>
                  <div className="adm-mcard-line">{r.status === "rewarded" ? `Hadiah +${r.rewardDays} hari · sisa ${r.rewardRemainingDays} hari` : r.status === "pending" ? "Hadiah menunggu pembelian pertama diaktifkan admin" : "Hadiah dibatalkan"} · {fmtShort(r.createdAt)}</div>
                  {r.cancelReason && <div className="adm-mcard-reason">Alasan: {r.cancelReason}</div>}
                  {r.status !== "cancelled" && (
                    <div className="adm-mcard-actions">
                      <button type="button" className="ghost sm" onClick={() => { setCancelId(r.id); setCancelReason(""); }}>{r.status === "pending" ? "Batalkan ajakan" : "Batalkan hadiah"}</button>
                    </div>
                  )}
                </div>
              ))}
              {!referrals.length && !loading && <div className="adm-mcard adm-mcard-empty">Belum ada referral.</div>}
            </div>
            {cancelTarget && (
              <div className="adm-edit-panel">
                <h2>{cancelTarget.status === "pending" ? "Batalkan ajakan" : "Batalkan hadiah"}</h2>
                <p className="small muted" style={{ margin: "-4px 0 12px" }}>{cancelTarget.referrerStoreName} → {cancelTarget.referredStoreName}{cancelTarget.status === "rewarded" ? ` · menarik +${cancelTarget.rewardDays} hari untuk pengajak` : " · belum ada hadiah yang masuk"}.</p>
                <div className="adm-form referral-cancel-form">
                  <label htmlFor="cancel-reason">Alasan pembatalan (wajib)<input id="cancel-reason" placeholder="mis. transaksi tidak wajar" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={300} /></label>
                  <div className="adm-actions" style={{ paddingBottom: 2 }}>
                    <button type="button" className="danger" disabled={busy} onClick={cancelReferral}>Ya, batalkan</button>
                    <button type="button" className="ghost" onClick={() => { setCancelId(""); setCancelReason(""); }}>Batal</button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
