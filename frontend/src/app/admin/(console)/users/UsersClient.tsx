"use client";
import { useCallback, useEffect, useState } from "react";

type Access = { active: boolean; status: string; source: string; endsAt: string | null; remainingDays: number | null; revokedAt: string | null; revokeReason: string };
type Account = { userId: string; displayName: string; storeId: string; storeName: string; emailMasked: string; phoneMasked: string; createdAt: string; access: Access };
type Grant = { id: string; kind: string; days: number; startsAt: string; endsAt: string; status: string; cancelReason: string; createdAt: string };

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
const STATUS_LABEL: Record<string, string> = { exempt: "Akun lama (tidak dikunci)", active: "Aktif", expired: "Kedaluwarsa", none: "Belum ada akses" };
const KIND_LABEL: Record<string, string> = { voucher: "Voucher", referral_invite: "Bonus referral (diajak)", referral_reward: "Hadiah referral (pengajak)", admin_extend: "Perpanjangan admin" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data as T;
}

export function UsersClient() {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<{ userId: string; mode: "extend" | "revoke" } | null>(null);
  const [days, setDays] = useState(7);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState<{ userId: string; grants: Grant[] } | null>(null);

  const load = useCallback(async (q = query) => {
    setLoading(true); setError("");
    try {
      const data = await api<{ items: Account[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`);
      setItems(data.items);
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  }, [query]);

  useEffect(() => { void load(""); }, [load]);

  const submitAction = async (userId: string) => {
    if (!action) return;
    if (reason.trim().length < 3) { setError("Alasan wajib diisi (minimal 3 karakter)."); return; }
    const text = action.mode === "extend"
      ? `Perpanjang akses akun ini ${days} hari? Tindakan tercatat di log admin.`
      : "Cabut akses akun ini sekarang? Data dan riwayat toko tidak dihapus. Tindakan tercatat di log admin.";
    if (!window.confirm(text)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/users/${encodeURIComponent(userId)}/access`, {
        method: "POST",
        body: JSON.stringify(action.mode === "extend" ? { action: "extend", days, reason: reason.trim() } : { action: "revoke", reason: reason.trim() }),
      });
      setNotice(action.mode === "extend" ? `Akses diperpanjang ${days} hari.` : "Akses dicabut.");
      setAction(null); setReason("");
      await load(query);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const showDetail = async (userId: string) => {
    if (detail?.userId === userId) { setDetail(null); return; }
    setError("");
    try {
      const data = await api<{ account: Account & { recentGrants: Grant[] } }>(`/api/admin/users/${encodeURIComponent(userId)}`);
      setDetail({ userId, grants: data.account.recentGrants });
    } catch (err) { setError((err as Error).message); }
  };

  return (
    <div className="adm-stack">
      {error && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      <form className="adm-card inline" onSubmit={(e) => { e.preventDefault(); void load(query); }}>
        <input aria-label="Cari akun" placeholder="Cari nama, email, atau nama toko" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} />
        <button type="submit" disabled={loading}>Cari</button>
        <button type="button" className="ghost" onClick={() => { setQuery(""); void load(""); }}>Reset</button>
        <span className="small muted">{items.length} akun · email &amp; nomor disamarkan</span>
      </form>
      <div className="adm-card">
        <div className="adm-wrap">
          <table>
            <thead><tr><th>Akun / Toko</th><th>Email</th><th>No. HP</th><th>Status akses</th><th className="n">Sisa hari</th><th>Berakhir</th><th>Aksi</th></tr></thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.userId}>
                  <td><b>{a.storeName}</b><div className="small muted">{a.displayName} · terdaftar {fmt(a.createdAt)}</div></td>
                  <td className="mono small">{a.emailMasked || "–"}</td>
                  <td className="mono small">{a.phoneMasked || "–"}</td>
                  <td>
                    <span className={`adm-badge ${a.access.status === "active" || a.access.status === "exempt" ? "ok" : a.access.status === "expired" ? "warn" : "bad"}`}>{STATUS_LABEL[a.access.status] ?? a.access.status}</span>
                    {a.access.revokeReason && <div className="small muted">Dicabut: {a.access.revokeReason}</div>}
                  </td>
                  <td className="n">{a.access.status === "exempt" ? "∞" : a.access.remainingDays ?? 0}</td>
                  <td className="small">{a.access.status === "exempt" ? "Tidak dikunci" : fmt(a.access.endsAt)}</td>
                  <td>
                    <div className="adm-actions">
                      <button className="ghost sm" onClick={() => { setAction({ userId: a.userId, mode: "extend" }); setReason(""); setDays(7); }}>Perpanjang</button>
                      <button className="danger sm" onClick={() => { setAction({ userId: a.userId, mode: "revoke" }); setReason(""); }}>Cabut</button>
                      <button className="ghost sm" onClick={() => void showDetail(a.userId)}>{detail?.userId === a.userId ? "Tutup" : "Detail"}</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!items.length && !loading && <tr><td colSpan={7} className="muted">Tidak ada akun yang cocok.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {action && (() => {
        const target = items.find((a) => a.userId === action.userId);
        return (
          <div className="adm-card adm-action-panel" role="group" aria-label={action.mode === "extend" ? "Perpanjang akses" : "Cabut akses"}>
            <div className="small" style={{ marginBottom: 6 }}><b>{action.mode === "extend" ? "Perpanjang akses" : "Cabut akses"}</b> · {target?.storeName ?? "Akun"}<br />{action.mode === "extend" ? "Ditambahkan ke sisa akses berjalan." : "Data toko tetap aman, akses langsung dicabut."}</div>
            <div className="adm-inline-edit">
              {action.mode === "extend" && <label>Hari<input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>}
              <label>Alasan (wajib)<input placeholder="mis. kompensasi / penyalahgunaan" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>
              <div className="adm-actions"><button className={`sm ${action.mode === "revoke" ? "danger" : ""}`} disabled={busy} onClick={() => void submitAction(action.userId)}>Konfirmasi</button><button className="ghost sm" onClick={() => setAction(null)}>Batal</button></div>
            </div>
          </div>
        );
      })()}
      {detail && (
        <div className="adm-card">
          <h2>Riwayat akses akun</h2>
          <div className="adm-wrap">
            <table>
              <thead><tr><th>Jenis</th><th className="n">Hari</th><th>Mulai</th><th>Berakhir</th><th>Status</th><th>Alasan batal</th></tr></thead>
              <tbody>
                {detail.grants.map((g) => (
                  <tr key={g.id}><td>{KIND_LABEL[g.kind] ?? g.kind}</td><td className="n">{g.days}</td><td className="small">{fmt(g.startsAt)}</td><td className="small">{fmt(g.endsAt)}</td><td><span className={`adm-badge ${g.status === "active" ? "ok" : "bad"}`}>{g.status === "active" ? "Aktif" : "Dibatalkan"}</span></td><td className="small muted">{g.cancelReason || "–"}</td></tr>
                ))}
                {!detail.grants.length && <tr><td colSpan={6} className="muted">Belum ada riwayat hak akses.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
