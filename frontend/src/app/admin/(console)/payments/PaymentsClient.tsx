"use client";

import { useCallback, useEffect, useState } from "react";

type PaymentStatus = "pending" | "approved" | "rejected";

type PaymentItem = {
  id: string;
  code: string;
  storeId: string;
  userId: string;
  userName: string;
  emailMasked: string;
  phoneMasked: string;
  storeName: string;
  isDemo: boolean;
  packageName: string;
  amount: number;
  days: number;
  status: PaymentStatus;
  senderName: string;
  paidAt: string;
  createdAt: string;
  reviewedAt: string;
  reviewedBy: string;
  rejectReason: string;
  proofUrl: string;
  adminProofUrl: string;
  proofSize: number;
  proofSha256: string;
  grantId: string;
  grantEndsAt: string;
};

type PaymentConfig = {
  id: string; name: string; price: number; days: number; features: string[]; waNumber: string;
  qrisUrl: string; hasCustomQris: boolean; qrisUpdatedAt: string; updatedAt: string; updatedBy: string;
};

type Summary = { approvedAmount: number; approvedCount: number; pendingCount: number; rejectedCount: number; totalCount: number };

type AdminPaymentsData = { items: PaymentItem[]; summary: Summary; config: PaymentConfig; pending: number };

type ConfigForm = { name: string; price: string; days: string; features: string; waNumber: string };

const rp = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;
const fmt = (iso: string) => iso
  ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
  : "–";
const STATUS: Record<PaymentStatus, { label: string; tone: string }> = {
  pending: { label: "Menunggu dicek", tone: "warn" },
  approved: { label: "Aktif", tone: "ok" },
  rejected: { label: "Ditolak", tone: "bad" },
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

function PaymentCard({ item, onProof, onApprove, onReject }: {
  item: PaymentItem;
  onProof: (item: PaymentItem) => void;
  onApprove: (item: PaymentItem) => void;
  onReject: (item: PaymentItem) => void;
}) {
  const badge = STATUS[item.status];
  const reviewedLine = item.status === "approved"
    ? `Diaktifkan oleh ${item.reviewedBy || "admin"} · ${fmt(item.reviewedAt)}${item.grantEndsAt ? ` · Akses sampai ${fmt(item.grantEndsAt)}` : ""}`
    : item.status === "rejected"
      ? `Ditolak oleh ${item.reviewedBy || "admin"} · ${fmt(item.reviewedAt)} · Alasan: ${item.rejectReason || "–"}`
      : "";
  return (
    <article className="pay-card" data-code={item.code} data-status={item.status}>
      <div className="pay-card-head">
        <div style={{ minWidth: 0 }}>
          <div className="pay-store">{item.storeName} {item.isDemo && <span className="adm-badge demo">Demo</span>}</div>
          <div className="small muted">{item.userName} · {item.emailMasked}{item.phoneMasked ? ` · ${item.phoneMasked}` : ""}</div>
        </div>
        <span className={`adm-badge ${badge.tone}`}>{badge.label}</span>
      </div>
      <div className="pay-grid">
        <div><small>Nominal</small><b>{rp(item.amount)}</b></div>
        <div><small>Paket</small><span>{item.packageName} · {item.days} hari</span></div>
        <div><small>Kode pembayaran</small><span className="mono">{item.code}</span></div>
        <div><small>Dikirim</small><span>{fmt(item.createdAt)}</span></div>
        <div><small>Nama pengirim</small><span>{item.senderName || "–"}</span></div>
        <div><small>Waktu bayar</small><span>{item.paidAt ? fmt(item.paidAt) : "Tidak diisi"}</span></div>
      </div>
      {reviewedLine && <div className="small muted pay-review-line">{reviewedLine}</div>}
      <div className="adm-actions pay-card-actions">
        <button type="button" className="ghost sm" onClick={() => onProof(item)}>Lihat bukti</button>
        {item.status === "pending" && <button type="button" className="outline-ok sm" onClick={() => onApprove(item)}>Aktifkan</button>}
        {item.status === "pending" && <button type="button" className="outline-danger sm" onClick={() => onReject(item)}>Tolak</button>}
      </div>
    </article>
  );
}

export function PaymentsClient() {
  const [data, setData] = useState<AdminPaymentsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [configForm, setConfigForm] = useState<ConfigForm>({ name: "", price: "", days: "", features: "", waNumber: "" });
  const [configBusy, setConfigBusy] = useState(false);
  const [qrisFile, setQrisFile] = useState<File | null>(null);
  const [qrisInputKey, setQrisInputKey] = useState(0);
  const [qrisBusy, setQrisBusy] = useState(false);
  const [proofItem, setProofItem] = useState<PaymentItem | null>(null);
  const [approveTarget, setApproveTarget] = useState<PaymentItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PaymentItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const fillConfig = (config: PaymentConfig) => {
    setConfigForm({
      name: config.name, price: String(config.price), days: String(config.days),
      features: config.features.join("\n"), waNumber: config.waNumber,
    });
  };

  const load = useCallback(async () => {
    setError("");
    try {
      const next = await api<AdminPaymentsData>("/api/admin/payments");
      setData(next);
      fillConfig(next.config);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const closeModals = () => {
    if (actionBusy) return;
    setProofItem(null); setApproveTarget(null); setRejectTarget(null); setRejectReason(""); setModalError("");
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeModals(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const saveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setConfigBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ config: PaymentConfig }>("/api/admin/payments/config", {
        method: "PATCH",
        body: JSON.stringify({
          name: configForm.name, price: Number(configForm.price), days: Number(configForm.days),
          features: configForm.features, waNumber: configForm.waNumber,
        }),
      });
      setData((prev) => prev ? { ...prev, config: result.config } : prev);
      fillConfig(result.config);
      setNotice("Paket pembayaran disimpan. Halaman pengguna memakai data terbaru tanpa rilis ulang.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConfigBusy(false);
    }
  };

  const submitQris = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!qrisFile) { setError("Pilih gambar QRIS terlebih dahulu."); return; }
    if (qrisFile.size > 5 * 1024 * 1024) { setError("Ukuran gambar QRIS maksimal 5 MB."); return; }
    setQrisBusy(true); setError(""); setNotice("");
    try {
      const form = new FormData();
      form.append("qris", qrisFile);
      const result = await api<{ config: PaymentConfig }>("/api/admin/payments/qris", { method: "POST", body: form });
      setData((prev) => prev ? { ...prev, config: result.config } : prev);
      fillConfig(result.config);
      setQrisFile(null);
      setQrisInputKey((value) => value + 1);
      setNotice("Gambar QRIS diperbarui.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setQrisBusy(false);
    }
  };

  const confirmApprove = async () => {
    if (!approveTarget) return;
    setActionBusy(true); setModalError("");
    try {
      const result = await api<{ payment: PaymentItem; referralReward?: { rewardDays: number } | null }>(`/api/admin/payments/${encodeURIComponent(approveTarget.id)}/approve`, {
        method: "POST", body: JSON.stringify({}),
      });
      setNotice(`Pembayaran ${result.payment.code} diaktifkan · akses ditambah ${result.payment.days} hari.${result.referralReward ? ` Pengajak referral mendapat +${result.referralReward.rewardDays} hari.` : ""}`);
      setApproveTarget(null);
      await load();
    } catch (err) {
      setModalError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const confirmReject = async () => {
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) { setModalError("Alasan penolakan wajib diisi (minimal 3 karakter)."); return; }
    setActionBusy(true); setModalError("");
    try {
      const result = await api<{ payment: PaymentItem }>(`/api/admin/payments/${encodeURIComponent(rejectTarget.id)}/reject`, {
        method: "POST", body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      setNotice(`Pembayaran ${result.payment.code} ditolak. Pengguna bisa mengirim ulang bukti.`);
      setRejectTarget(null); setRejectReason("");
      await load();
    } catch (err) {
      setModalError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) return <div className="adm-card"><p className="muted" style={{ margin: 0 }}>Memuat pembayaran…</p></div>;
  if (!data) return <div className="adm-card"><div className="adm-alert err" role="alert">{error || "Gagal memuat pembayaran."}</div></div>;

  const pendingItems = data.items.filter((item) => item.status === "pending");
  const historyItems = data.items.filter((item) => item.status !== "pending");
  const qrisPreview = data.config.hasCustomQris
    ? `/api/admin/payments/qris?v=${encodeURIComponent(data.config.qrisUpdatedAt || "custom")}`
    : data.config.qrisUrl;

  return (
    <div className="adm-stack">
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}

      <div className="adm-grid adm-grid-3">
        <div className="adm-card kpi">
          <div className="label">Menunggu dicek</div>
          <div className="value">{data.summary.pendingCount}</div>
          <div className="small muted">perlu bukti diperiksa dan dikonfirmasi</div>
        </div>
        <div className="adm-card kpi">
          <div className="label">Pemasukan QRIS</div>
          <div className="value">{rp(data.summary.approvedAmount)}</div>
          <div className="small muted">{data.summary.approvedCount} pembayaran aktif · {data.summary.rejectedCount} ditolak</div>
        </div>
        <div className="adm-card kpi">
          <div className="label">Paket berjalan</div>
          <div className="value" style={{ fontSize: 22 }}>{data.config.name}</div>
          <div className="small muted">{rp(data.config.price)} · akses {data.config.days} hari per pembelian</div>
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Ringkasan pemasukan hanya menghitung pembayaran QRIS nyata; toko demo tidak dihitung.</p>

      <section className="adm-card">
        <h2>Menunggu dicek {pendingItems.length > 0 && <span className="adm-badge warn">{pendingItems.length}</span>}</h2>
        {pendingItems.length ? (
          <div className="pay-list">
            {pendingItems.map((item) => (
              <PaymentCard key={item.id} item={item} onProof={setProofItem} onApprove={(target) => { setModalError(""); setApproveTarget(target); }} onReject={(target) => { setModalError(""); setRejectReason(""); setRejectTarget(target); }} />
            ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Tidak ada pembayaran yang menunggu dicek.</p>
        )}
      </section>

      <section className="adm-card">
        <h2>Riwayat pembayaran</h2>
        {historyItems.length ? (
          <div className="pay-list">
            {historyItems.map((item) => (
              <PaymentCard key={item.id} item={item} onProof={setProofItem} onApprove={setApproveTarget} onReject={setRejectTarget} />
            ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Belum ada riwayat pembayaran yang diproses.</p>
        )}
      </section>

      <section className="adm-card">
        <h2>Pengaturan paket &amp; QRIS</h2>
        <p className="small muted" style={{ marginTop: -6 }}>Perubahan di sini langsung dipakai halaman pengguna tanpa rilis ulang. Nominal ditentukan server dari harga ini.</p>
        <form className="adm-form pay-config-form" onSubmit={saveConfig}>
          <label htmlFor="pay-name">Nama paket
            <input id="pay-name" required maxLength={60} value={configForm.name} onChange={(e) => setConfigForm({ ...configForm, name: e.target.value })} />
          </label>
          <label htmlFor="pay-price">Harga (Rp)
            <input id="pay-price" type="number" min={1000} max={100000000} step={1000} required value={configForm.price} onChange={(e) => setConfigForm({ ...configForm, price: e.target.value })} />
          </label>
          <label htmlFor="pay-days">Lama akses (hari)
            <input id="pay-days" type="number" min={1} max={365} required value={configForm.days} onChange={(e) => setConfigForm({ ...configForm, days: e.target.value })} />
          </label>
          <label htmlFor="pay-wa">Nomor WhatsApp admin
            <input id="pay-wa" required inputMode="tel" placeholder="6285745406075" value={configForm.waNumber} onChange={(e) => setConfigForm({ ...configForm, waNumber: e.target.value })} />
          </label>
          <label htmlFor="pay-features" className="pay-features-field">Isi paket (satu poin per baris, maks 8)
            <textarea id="pay-features" required rows={5} value={configForm.features} onChange={(e) => setConfigForm({ ...configForm, features: e.target.value })} />
          </label>
          <div className="pay-config-action"><button type="submit" disabled={configBusy}>{configBusy ? "Menyimpan…" : "Simpan paket"}</button></div>
        </form>
        <div className="pay-qris-setting">
          <div>
            <div className="small bold" style={{ marginBottom: 6 }}>Gambar QRIS saat ini</div>
            <img className="pay-qris-preview" src={qrisPreview} alt="Gambar QRIS saat ini" />
            <div className="small muted" style={{ marginTop: 6 }}>
              {data.config.hasCustomQris ? `QRIS kustom · diperbarui ${fmt(data.config.qrisUpdatedAt)}` : "QRIS bawaan · belum diganti dari admin"}
            </div>
          </div>
          <form className="pay-qris-upload" onSubmit={submitQris}>
            <label htmlFor="pay-qris-file" className="small bold">Ganti gambar QRIS (JPG, PNG, WebP, HEIC · maks 5 MB)</label>
            <input key={qrisInputKey} id="pay-qris-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" onChange={(e) => setQrisFile(e.target.files?.[0] ?? null)} />
            <button type="submit" disabled={!qrisFile || qrisBusy}>{qrisBusy ? "Mengunggah…" : "Unggah QRIS"}</button>
            <p className="small muted" style={{ margin: 0 }}>Isi kode QRIS tidak diubah sistem; gambar baru dipakai apa adanya setelah dibersihkan metadatanya.</p>
          </form>
        </div>
      </section>

      {proofItem && (
        <div className="adm-modal-bg" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) closeModals(); }}>
          <div className="adm-modal pay-proof-modal" role="dialog" aria-modal="true" aria-labelledby="pay-proof-title">
            <div className="adm-modal-head">
              <h2 id="pay-proof-title">Bukti bayar {proofItem.code}</h2>
              <button type="button" className="ghost sm" onClick={closeModals} aria-label="Tutup bukti bayar">Tutup</button>
            </div>
            <p className="small muted">{proofItem.storeName} · {proofItem.userName} · {rp(proofItem.amount)} · {proofItem.senderName}{proofItem.paidAt ? ` · bayar ${fmt(proofItem.paidAt)}` : ""}</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="pay-proof-img" src={proofItem.adminProofUrl} alt={`Bukti bayar ${proofItem.code}`} />
            <div className="adm-modal-actions"><button type="button" className="ghost" onClick={closeModals}>Tutup</button></div>
          </div>
        </div>
      )}

      {approveTarget && (
        <div className="adm-modal-bg" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) closeModals(); }}>
          <div className="adm-modal" role="dialog" aria-modal="true" aria-labelledby="pay-approve-title">
            <div className="adm-modal-head"><h2 id="pay-approve-title">Aktifkan pembayaran ini?</h2></div>
            <p className="small">Pembayaran <b>{approveTarget.code}</b> dari <b>{approveTarget.storeName}</b> sebesar <b>{rp(approveTarget.amount)}</b>.</p>
            <p className="small">Akses akan ditambah <b>{approveTarget.days} hari</b> ke sisa akses akun saat ini (atau mulai sekarang jika sudah habis). Tindakan ini hanya bisa dilakukan sekali dan tercatat atas nama admin yang menyetujui.</p>
            <p className="small pay-approve-warning">Pastikan uangnya sudah masuk di aplikasi QRIS, bukan hanya dari gambar bukti.</p>
            {modalError && <div className="adm-alert err" role="alert">{modalError}</div>}
            <div className="adm-modal-actions">
              <button type="button" className="ghost" disabled={actionBusy} onClick={closeModals}>Batal</button>
              <button type="button" className="ok" disabled={actionBusy} onClick={() => void confirmApprove()}>{actionBusy ? "Memproses…" : "Ya, aktifkan"}</button>
            </div>
          </div>
        </div>
      )}

      {rejectTarget && (
        <div className="adm-modal-bg" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) closeModals(); }}>
          <div className="adm-modal" role="dialog" aria-modal="true" aria-labelledby="pay-reject-title">
            <div className="adm-modal-head"><h2 id="pay-reject-title">Tolak pembayaran ini?</h2></div>
            <p className="small">Pembayaran <b>{rejectTarget.code}</b> dari <b>{rejectTarget.storeName}</b> sebesar <b>{rp(rejectTarget.amount)}</b> akan ditolak. Alasan ditampilkan ke pengguna agar bisa mengirim ulang bukti.</p>
            <label className="adm-field" htmlFor="pay-reject-reason">Alasan penolakan
              <textarea id="pay-reject-reason" rows={3} maxLength={300} placeholder="Mis. bukti tidak terbaca atau nominal tidak sesuai" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
            </label>
            {modalError && <div className="adm-alert err" role="alert">{modalError}</div>}
            <div className="adm-modal-actions">
              <button type="button" className="ghost" disabled={actionBusy} onClick={closeModals}>Batal</button>
              <button type="button" className="danger" disabled={actionBusy} onClick={() => void confirmReject()}>{actionBusy ? "Memproses…" : "Ya, tolak"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
