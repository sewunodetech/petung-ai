"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { PaymentPromoState } from "@/lib/payment-promo";

type PaymentConfig = {
  id: string; name: string; price: number; days: number; features: string[]; waNumber: string;
  qrisUrl: string; hasCustomQris: boolean; qrisUpdatedAt: string; updatedAt: string; updatedBy: string;
};

type PaymentSubmission = {
  id: string; code: string; packageName: string; amount: number; days: number;
  status: "pending" | "approved" | "rejected";
  senderName: string; paidAt: string; createdAt: string; reviewedAt: string; rejectReason: string;
  proofUrl: string; proofSize: number; whatsappUrl: string; grantEndsAt: string;
};

type PaymentsData = {
  paymentsOpen: boolean;
  config: PaymentConfig;
  promo?: PaymentPromoState;
  account: { storeName: string; email: string };
  latest: PaymentSubmission | null;
  pending: PaymentSubmission | null;
  history: PaymentSubmission[];
};

const MAX_PROOF_BYTES = 5 * 1024 * 1024;
/* Vercel Functions reject request bodies above 4.5 MB, so oversized HEIC that the browser cannot
 * re-encode must be refused with a clear message before multipart upload. */
const HEIC_SAFE_BYTES = 3.5 * 1024 * 1024;
const HEIC_TOO_LARGE_MESSAGE = "Foto HEIC terlalu besar untuk dikirim. Pilih tangkapan layar atau JPG (disarankan di bawah 3,5 MB), lalu unggah ulang.";
const isHeicFile = (file: File) => /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]$/i.test(file.type);
const STATUS_LABEL: Record<PaymentSubmission["status"], string> = {
  pending: "Menunggu dicek", approved: "Aktif", rejected: "Ditolak",
};
const STATUS_TONE: Record<PaymentSubmission["status"], string> = {
  pending: "warn", approved: "ok", rejected: "err",
};
const fmtDate = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
  : "Belum ada";
const rupiah = (amount: number) => `Rp${Math.round(amount).toLocaleString("id-ID")}`;

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch {}
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch { return false; }
}

/**
 * Large photos are re-encoded in the browser when possible so uploads stay below hosting body limits
 * (Vercel Functions cap request bodies at 4.5 MB). Browsers that cannot decode a large HEIC get a
 * clear instruction to pick a screenshot or JPG instead; the server still validates everything.
 */
async function prepareProof(file: File): Promise<File> {
  const heic = isHeicFile(file);
  if (file.size <= HEIC_SAFE_BYTES) return file;
  let result = file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 1800;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close?.();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
      if (blob && blob.size < file.size) result = new File([blob], "bukti-bayar.jpg", { type: "image/jpeg" });
    } else {
      bitmap.close?.();
    }
  } catch {}
  if (result.size <= HEIC_SAFE_BYTES) return result;
  if (heic) throw new Error(HEIC_TOO_LARGE_MESSAGE);
  return result;
}

export default function Pay() {
  const [data, setData] = useState<PaymentsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [senderName, setSenderName] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileInputKey, setFileInputKey] = useState(0);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/payments", { cache: "no-store" });
      if (res.status === 401) { window.location.assign("/login?next=%2Fbayar"); return; }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Gagal memuat halaman pembayaran.");
      setData(json as PaymentsData);
      setLoadError("");
    } catch (err) {
      setLoadError((err as Error).message || "Gagal memuat halaman pembayaran.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!proofFile) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(proofFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [proofFile]);

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFormError(""); setNotice("");
    if (file.size > MAX_PROOF_BYTES) {
      setFormError(isHeicFile(file)
        ? "Ukuran foto HEIC maksimal 5 MB. Pilih tangkapan layar atau JPG yang lebih kecil."
        : "Ukuran bukti bayar maksimal 5 MB. Pilih tangkapan layar atau JPG yang lebih kecil.");
      setProofFile(null); event.target.value = "";
      return;
    }
    const okExtension = /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
    const okType = !file.type || /^image\/(jpe?g|png|webp|heic|heif)$/i.test(file.type);
    if (!okType && !okExtension) {
      setFormError("Bukti bayar harus berupa gambar JPG, PNG, WebP, atau HEIC.");
      setProofFile(null); event.target.value = "";
      return;
    }
    setProofFile(file);
  };

  const copyAmount = async () => {
    if (!data) return;
    const price = data.promo?.active ? data.promo.price : data.config.price;
    const ok = await copyText(String(price));
    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 2000); }
    else setFormError("Gagal menyalin nominal. Salin manual sesuai angka di atas.");
  };

  const downloadQris = async () => {
    if (!data) return;
    const config = data.config;
    try {
      const res = await fetch(config.qrisUrl, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("download failed");
      const blob = await res.blob();
      const extension = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
      const slug = config.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "paket";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `qris-${slug}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch {
      window.open(config.qrisUrl, "_blank", "noopener,noreferrer");
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!proofFile) { setFormError("Pilih atau foto bukti bayar terlebih dahulu."); return; }
    if (senderName.trim().length < 2) { setFormError("Nama pengirim wajib diisi (minimal 2 karakter)."); return; }
    setSubmitting(true); setFormError(""); setNotice("");
    const wasHeic = isHeicFile(proofFile);
    try {
      const prepared = await prepareProof(proofFile);
      const fd = new FormData();
      fd.append("proof", prepared, prepared.name || "bukti-bayar.jpg");
      fd.append("senderName", senderName.trim());
      if (paidAt) fd.append("paidAt", paidAt);
      const res = await fetch("/api/v1/payments", { method: "POST", body: fd });
      const text = await res.text();
      let json: { error?: string; amount?: number } = {};
      try { json = text ? JSON.parse(text) as { error?: string; amount?: number } : {}; } catch {}
      if (!res.ok) {
        if (res.status === 413) {
          throw new Error(json.error || (wasHeic
            ? HEIC_TOO_LARGE_MESSAGE
            : "Ukuran bukti bayar terlalu besar untuk dikirim. Pilih tangkapan layar atau JPG yang lebih kecil."));
        }
        throw new Error(json.error || "Gagal mengirim bukti bayar.");
      }
      setSenderName(""); setPaidAt(""); setProofFile(null); setFormError("");
      setFileInputKey((value) => value + 1);
      setRenewOpen(false);
      const expected = data ? (data.promo?.active ? data.promo.price : data.config.price) : null;
      setNotice(json.amount && expected !== null && json.amount !== expected
        ? `Bukti bayar terkirim dengan nominal ${rupiah(json.amount)}. Slot diskon sudah habis atau harga berubah.`
        : "Bukti bayar terkirim. Pembayaran menunggu dicek admin.");
      await load();
    } catch (err) {
      setFormError((err as Error).message || "Gagal mengirim bukti bayar.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="card stack"><div className="skeleton" aria-label="Memuat pembayaran" /></div>;
  if (!data) {
    return (
      <div className="card stack">
        <p className="access-msg err" role="alert">{loadError || "Gagal memuat halaman pembayaran."}</p>
        <button type="button" className="btn btn-soft btn-block" onClick={() => { setLoading(true); void load(); }}>Coba lagi</button>
      </div>
    );
  }

  if (!data.paymentsOpen) {
    return (
      <div className="card stack pay-soon-card" role="note">
        <div>
          <div className="section-title" style={{ margin: "0 0 4px" }}>Paket berbayar segera dibuka</div>
          <p className="small muted" style={{ margin: 0 }}>
            Pembayaran QRIS manual belum dibuka karena admin belum dapat masuk untuk memeriksa bukti bayar. Silakan coba lagi nanti atau pakai kode voucher.
          </p>
        </div>
        <Link className="btn btn-soft btn-block" href="/kasir">Kembali ke kasir</Link>
      </div>
    );
  }

  const { config, pending, latest, history } = data;
  const promo = data.promo;
  const effectivePrice = promo?.active ? promo.price : config.price;
  const isPending = Boolean(pending);
  const isActive = !pending && latest?.status === "approved";
  /* While waiting for review or already active, keep QRIS + upload hidden so users do not pay twice.
   * Active users can reopen the steps explicitly with "Perpanjang". Rejected users see the form to resubmit. */
  const showSteps = !isPending && (!isActive || renewOpen);
  const formTitle = latest?.status === "rejected"
    ? "Kirim ulang bukti bayar"
    : latest?.status === "approved"
      ? "Beli paket lagi (tambah hari)"
      : "Unggah bukti bayar";
  const statusItem = pending ?? latest;

  return (
    <div className="pay-page stack">
      {/* Package summary — price, duration, and contents are shown before paying */}
      <section className="card stack pay-package-card" aria-labelledby="pay-package-title">
        <div className="pay-package-head">
          <div>
            <div className="small muted bold" style={{ textTransform: "uppercase", letterSpacing: ".05em" }}>Paket berbayar</div>
            <h2 id="pay-package-title" className="pay-package-name">{config.name}</h2>
            <div className="small muted">Akses {config.days} hari per pembelian · ditambahkan ke sisa akses</div>
          </div>
          {!promo?.active && <div className="pay-price">{rupiah(config.price)}</div>}
        </div>
        {promo?.active && (
          <div className="pay-promo-box">
            <div className="pay-promo-price-row">
              <span className="pay-price-old">{rupiah(config.price)}</span>
              <span className="pay-price">{rupiah(effectivePrice)}</span>
              <span className="pay-promo-term">/bulan</span>
            </div>
            <span className="pay-promo-label">{promo.label}</span>
            <p className="pay-promo-note">{promo.note}</p>
            <p className="pay-promo-slots">Sisa {promo.remaining} dari {promo.quota} slot</p>
          </div>
        )}
        <ul className="pay-feature-list">
          {config.features.map((feature) => (
            <li key={feature}><span aria-hidden className="pay-check">✓</span><span>{feature}</span></li>
          ))}
        </ul>
      </section>

      {/* Payment status: pending / rejected / approved */}
      {statusItem && (
        <section className={`card stack pay-status-card is-${statusItem.status}`} aria-labelledby="pay-status-title">
          <div className="row between" style={{ alignItems: "flex-start", gap: 10 }}>
            <div>
              <div className="small muted bold" style={{ textTransform: "uppercase", letterSpacing: ".05em" }}>Status pembayaran</div>
              <h2 id="pay-status-title" className="pay-status-title">{STATUS_LABEL[statusItem.status]}</h2>
            </div>
            <span className={`pay-status-badge ${STATUS_TONE[statusItem.status]}`}>{STATUS_LABEL[statusItem.status]}</span>
          </div>
          <div className="pay-status-meta">
            <div><small>Kode pembayaran</small><b className="mono pay-code">{statusItem.code}</b></div>
            <div><small>Paket</small><span>{statusItem.packageName} · {rupiah(statusItem.amount)}</span></div>
            <div><small>Dikirim</small><span>{fmtDate(statusItem.createdAt)}</span></div>
            <div><small>Akses ditambah</small><span>{statusItem.days} hari</span></div>
          </div>
          {statusItem.status === "pending" && (
            <p className="small muted" style={{ margin: 0 }}>
              Bukti sedang menunggu dicek admin. Akun belum aktif sampai admin mengonfirmasi pembayaran.
            </p>
          )}
          {statusItem.status === "rejected" && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="pay-reject-box" role="alert">
                <b>Pembayaran ditolak.</b>
                <div>Alasan: {statusItem.rejectReason || "Bukti belum sesuai."}</div>
                <div className="small" style={{ marginTop: 4 }}>Silakan periksa kembali lalu kirim ulang bukti bayar di bawah.</div>
              </div>
              <a className="btn btn-green btn-block pay-wa-btn" href={statusItem.whatsappUrl} target="_blank" rel="noopener noreferrer">
                Tanya admin di WhatsApp
              </a>
            </div>
          )}
          {statusItem.status === "approved" && (
            <p className="small" style={{ margin: 0 }}>
              Pembayaran sudah aktif{statusItem.grantEndsAt ? ` · berlaku sampai ${fmtDate(statusItem.grantEndsAt)}` : ""}. Akses ditambahkan ke sisa hari akun Anda.
            </p>
          )}
          {statusItem.status === "pending" && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="pay-proof-row">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="pay-proof-thumb" src={statusItem.proofUrl} alt={`Bukti bayar ${statusItem.code}`} />
                <div className="small muted">
                  Bukti terkirim{statusItem.senderName ? ` atas nama ${statusItem.senderName}` : ""}{statusItem.paidAt ? ` · waktu bayar ${fmtDate(statusItem.paidAt)}` : ""}.
                </div>
              </div>
              <a className="btn btn-green btn-block pay-wa-btn" href={statusItem.whatsappUrl} target="_blank" rel="noopener noreferrer">
                Tanya admin di WhatsApp
              </a>
            </div>
          )}
          {statusItem.status === "approved" && (
            <div className="stack" style={{ gap: 8 }}>
              <Link className="btn btn-primary btn-block" href="/kasir">Buka kasir</Link>
              {!renewOpen && (
                <button type="button" className="btn btn-soft btn-block" onClick={() => setRenewOpen(true)}>Perpanjang</button>
              )}
            </div>
          )}
        </section>
      )}

      {showSteps && (
        <>
      {/* QRIS payment instructions */}
      <section className="card stack pay-qris-card" aria-labelledby="pay-qris-title">
        <div>
          <div className="section-title" id="pay-qris-title" style={{ margin: "0 0 4px" }}>1. Bayar lewat QRIS</div>
          <p className="small muted" style={{ margin: 0 }}>Pindai QRIS atau unduh gambarnya, lalu bayar sesuai nominal.</p>
        </div>
        <div className="pay-qris-frame">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="pay-qris-image" src={config.qrisUrl} alt={`QRIS ${config.name}`} />
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-soft compact-btn" onClick={() => void downloadQris()}>Unduh QRIS</button>
          <a className="btn btn-ghost compact-btn" href={config.qrisUrl} target="_blank" rel="noopener noreferrer">Buka gambar QRIS</a>
        </div>
        <div className="pay-note" role="note">Nama penerima yang muncul: webkitin, Service</div>
        <div className="pay-amount-row">
          <div>
            <div className="small muted bold">Nominal</div>
            <div className="pay-amount-value">{rupiah(effectivePrice)}</div>
          </div>
          <button type="button" className="btn btn-soft compact-btn" onClick={() => void copyAmount()}>{copied ? "Tersalin" : "Salin nominal"}</button>
        </div>
        <div className="pay-note is-muted">Pembayaran manual ini tidak mengaktifkan akun otomatis. Admin mengecek bukti bayar lebih dulu.</div>
      </section>

      {/* Upload proof */}
      {showSteps && (
        <section className="card stack pay-upload-card" aria-labelledby="pay-upload-title">
          <div>
            <div className="section-title" id="pay-upload-title" style={{ margin: "0 0 4px" }}>2. {formTitle}</div>
            <p className="small muted" style={{ margin: 0 }}>Unggah foto bukti transfer QRIS. Format JPG, PNG, WebP, atau HEIC, maksimal 5 MB.</p>
          </div>
          {notice && <p className="access-msg ok" role="status">{notice}</p>}
          {formError && <p className="access-msg err" role="alert">{formError}</p>}
          <form className="stack" onSubmit={submit} noValidate>
            <div className="pay-upload-actions">
              <label className="btn btn-soft compact-btn pay-upload-btn" htmlFor="pay-proof-camera">Ambil foto kamera</label>
              <input key={`camera-${fileInputKey}`} id="pay-proof-camera" className="pay-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" capture="environment" onChange={onPick} disabled={submitting} />
              <label className="btn btn-ghost compact-btn pay-upload-btn" htmlFor="pay-proof-gallery">Pilih dari galeri</label>
              <input key={`gallery-${fileInputKey}`} id="pay-proof-gallery" className="pay-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" onChange={onPick} disabled={submitting} />
            </div>
            {proofFile && (
              <div className="pay-preview-row">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="pay-preview" src={previewUrl} alt="Pratinjau bukti bayar" />
                <div className="small">
                  <b>{proofFile.name}</b>
                  <div className="muted">{(proofFile.size / 1024).toFixed(0)} KB · siap diunggah</div>
                </div>
              </div>
            )}
            <div>
              <label className="field-label" htmlFor="pay-sender">Nama pengirim</label>
              <input id="pay-sender" className="field" type="text" autoComplete="name" placeholder="Nama pemilik rekening / pengirim" value={senderName} onChange={(e) => setSenderName(e.target.value)} disabled={submitting} maxLength={80} />
            </div>
            <div>
              <label className="field-label" htmlFor="pay-paid-at">Waktu bayar (opsional)</label>
              <input id="pay-paid-at" className="field" type="datetime-local" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} disabled={submitting} />
            </div>
            <button className="btn btn-primary btn-block" type="submit" disabled={submitting || !proofFile}>
              {submitting ? "Mengirim…" : "Saya sudah bayar"}
            </button>
            <p className="small muted" style={{ margin: 0 }}>Satu akun hanya bisa punya satu pengajuan yang menunggu dicek. Akun tidak aktif otomatis.</p>
          </form>
        </section>
      )}
        </>
      )}
      {isPending && (
        <section className="card stack">
          <p className="small muted" style={{ margin: 0 }}>
            Langkah pembayaran disembunyikan sementara supaya tidak membayar dua kali. Form unggah bukti terbuka lagi setelah admin menolak pengajuan ini.
          </p>
        </section>
      )}

      {/* History */}
      {history.length > 0 && (
        <section className="card stack" aria-labelledby="pay-history-title">
          <div className="section-title" id="pay-history-title" style={{ margin: 0 }}>Riwayat pembayaran</div>
          <ul className="pay-history-list">
            {history.map((item) => (
              <li key={item.id} className="pay-history-item">
                <div className="row between" style={{ gap: 8, alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="bold">{item.packageName} · {rupiah(item.amount)}</div>
                    <div className="small muted">Kode {item.code} · dikirim {fmtDate(item.createdAt)}</div>
                    {item.status === "rejected" && <div className="small pay-reject-text">Ditolak: {item.rejectReason || "Bukti belum sesuai."}</div>}
                    {item.status === "approved" && item.grantEndsAt && <div className="small muted">Aktif sampai {fmtDate(item.grantEndsAt)}</div>}
                  </div>
                  <span className={`pay-status-badge ${STATUS_TONE[item.status]}`}>{STATUS_LABEL[item.status]}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
