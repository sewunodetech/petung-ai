"use client";
import { useCallback, useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";

type Access = { active: boolean; status: string; source: string; endsAt: string | null; remainingDays: number | null; revokedAt: string | null; revokeReason: string };
type Account = { userId: string; displayName: string; storeId: string; storeName: string; emailMasked: string; phoneMasked: string; createdAt: string; isDemo: boolean; access: Access };
type Grant = { id: string; kind: string; days: number; startsAt: string; endsAt: string; status: string; cancelReason: string; createdAt: string };
type Action = { userId: string; mode: "extend" | "revoke" };

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
const fmtDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }) : "–";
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
  const [action, setAction] = useState<Action | null>(null);
  const [days, setDays] = useState(7);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState<{ userId: string; grants: Grant[] } | null>(null);
  const [more, setMore] = useState<{ userId: string; top: number; left: number } | null>(null);

  const load = useCallback(async (q = query) => {
    setLoading(true); setError(""); setMore(null);
    try {
      const data = await api<{ items: Account[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`);
      setItems(data.items);
    } catch (err) { setError((err as Error).message); }
    finally { setLoading(false); }
  }, [query]);

  useEffect(() => { void load(""); }, [load]);

  useEffect(() => {
    if (!action && !more) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setAction(null); setMore(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [action, more]);

  useEffect(() => {
    if (!more) return;
    const close = () => setMore(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [more]);

  const openMore = (event: ReactMouseEvent<HTMLButtonElement>, userId: string) => {
    event.stopPropagation();
    if (more?.userId === userId) { setMore(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 184;
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width));
    const height = 92;
    const top = rect.bottom + 6 + height > window.innerHeight ? Math.max(8, rect.top - height - 6) : rect.bottom + 6;
    setMore({ userId, top, left });
  };

  const openAction = (userId: string, mode: Action["mode"]) => {
    setAction({ userId, mode });
    setReason("");
    setDays(7);
    setError(""); setNotice("");
  };

  const submitAction = async () => {
    if (!action) return;
    if (reason.trim().length < 3) { setError("Alasan wajib diisi (minimal 3 karakter)."); return; }
    const text = action.mode === "extend"
      ? `Perpanjang akses akun ini ${days} hari? Tindakan tercatat di log admin.`
      : "Cabut akses akun ini sekarang? Data dan riwayat toko tidak dihapus. Tindakan tercatat di log admin.";
    if (!window.confirm(text)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/users/${encodeURIComponent(action.userId)}/access`, {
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

  const toggleDemo = async (account: Account) => {
    const next = !account.isDemo;
    const text = next
      ? "Tandai toko ini sebagai demo? Toko demo dikecualikan dari semua analitik admin. Tindakan tercatat di log admin."
      : "Lepas tanda demo toko ini? Toko akan dihitung lagi di analitik admin. Tindakan tercatat di log admin.";
    if (!window.confirm(text)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/users/${encodeURIComponent(account.userId)}/demo`, { method: "POST", body: JSON.stringify({ demo: next }) });
      setNotice(next ? "Toko ditandai demo dan dikecualikan dari analitik." : "Tanda demo dilepas; toko dihitung lagi di analitik.");
      await load(query);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const actionAccount = action ? items.find((a) => a.userId === action.userId) : null;

  return (
    <div className="adm-stack">
      {error && !action && <div className="adm-alert err" role="alert">{error}</div>}
      {notice && <div className="adm-alert ok" role="status">{notice}</div>}
      <form className="adm-card adm-toolbar" onSubmit={(e) => { e.preventDefault(); void load(query); }}>
        <input aria-label="Cari akun" placeholder="Cari nama, email, atau nama toko" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} />
        <button type="submit" disabled={loading}>Cari</button>
        <button type="button" className="ghost" onClick={() => { setQuery(""); void load(""); }}>Reset</button>
        <span className="small muted adm-toolbar-count">{items.length} akun</span>
      </form>
      <div className="adm-card">
        <div className="adm-wrap adm-desktop-table">
          <table>
            <thead><tr><th>Akun / Toko</th><th>Email</th><th>No. HP</th><th>Status akses</th><th className="n">Sisa hari</th><th>Berakhir</th><th>Aksi</th></tr></thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.userId}>
                  <td data-label="Akun / Toko"><span className="adm-store-name"><b>{a.storeName}</b>{a.isDemo && <span className="adm-badge demo">Demo</span>}</span><div className="small muted nowrap">Terdaftar {fmtDate(a.createdAt)}</div></td>
                  <td className="nowrap" data-label="Email">{a.emailMasked || "–"}</td>
                  <td className="nowrap" data-label="No. HP">{a.phoneMasked || "–"}</td>
                  <td data-label="Status akses">
                    <span className={`adm-badge ${a.access.status === "active" || a.access.status === "exempt" ? "ok" : a.access.status === "expired" ? "warn" : "bad"}`}>{STATUS_LABEL[a.access.status] ?? a.access.status}</span>
                    {a.access.revokeReason && <div className="small muted">Dicabut: {a.access.revokeReason}</div>}
                  </td>
                  <td className="n" data-label="Sisa hari">{a.access.status === "exempt" ? "∞" : a.access.remainingDays ?? 0}</td>
                  <td className="nowrap" data-label="Berakhir">{a.access.status === "exempt" ? "Tidak dikunci" : fmtDate(a.access.endsAt)}</td>
                  <td data-label="Aksi">
                    <div className="adm-actions adm-row-actions">
                      {a.access.status !== "exempt" && <button type="button" className="ghost sm" onClick={() => openAction(a.userId, "extend")}>Perpanjang</button>}
                      {a.access.status === "active" && <button type="button" className="outline-danger sm" onClick={() => openAction(a.userId, "revoke")}>Cabut</button>}
                      <button type="button" className="ghost sm adm-btn-more" aria-label={`Aksi lainnya untuk ${a.storeName}`} aria-haspopup="menu" aria-expanded={more?.userId === a.userId} onClick={(e) => openMore(e, a.userId)}>⋯</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!items.length && !loading && <tr><td colSpan={7} data-label="" className="adm-table-empty">Tidak ada akun yang cocok.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="adm-mobile-cards" aria-label="Daftar pengguna">
          {items.map((a) => {
            const accessLine = a.access.status === "exempt" ? "Akun lama · tidak dikunci"
              : a.access.status === "active" ? `Sisa ${a.access.remainingDays ?? 0} hari · habis ${fmtDate(a.access.endsAt)}`
                : a.access.status === "expired" ? `Kedaluwarsa ${fmtDate(a.access.endsAt)}`
                  : "Belum ada akses";
            return (
              <div key={`m-${a.userId}`} className="adm-mcard">
                <div className="adm-mcard-top">
                  <span className="adm-mcard-title"><span className="adm-store-name"><b>{a.storeName}</b>{a.isDemo && <span className="adm-badge demo">Demo</span>}</span></span>
                  <span className={`adm-badge ${a.access.status === "active" || a.access.status === "exempt" ? "ok" : a.access.status === "expired" ? "warn" : "bad"}`}>{STATUS_LABEL[a.access.status] ?? a.access.status}</span>
                </div>
                <div className="adm-mcard-sub">{[a.emailMasked, a.phoneMasked].filter(Boolean).join(" · ") || "–"}</div>
                <div className="adm-mcard-line">{accessLine}</div>
                {a.access.revokeReason && <div className="adm-mcard-reason">Dicabut: {a.access.revokeReason}</div>}
                <div className="adm-mcard-actions adm-row-actions">
                  {a.access.status !== "exempt" && <button type="button" className="ghost sm" onClick={() => openAction(a.userId, "extend")}>Perpanjang</button>}
                  {a.access.status === "active" && <button type="button" className="outline-danger sm" onClick={() => openAction(a.userId, "revoke")}>Cabut</button>}
                  <button type="button" className="ghost sm adm-btn-more" aria-label={`Aksi lainnya untuk ${a.storeName}`} aria-haspopup="menu" aria-expanded={more?.userId === a.userId} onClick={(e) => openMore(e, a.userId)}>⋯</button>
                </div>
              </div>
            );
          })}
          {!items.length && !loading && <div className="adm-mcard adm-mcard-empty">Tidak ada akun yang cocok.</div>}
        </div>
      </div>
      {detail && (
        <div className="adm-card">
          <h2>Riwayat akses akun</h2>
          <div className="adm-wrap">
            <table className="adm-table-stack">
              <thead><tr><th>Jenis</th><th className="n">Hari</th><th>Mulai</th><th>Berakhir</th><th>Status</th><th>Alasan batal</th></tr></thead>
              <tbody>
                {detail.grants.map((g) => (
                  <tr key={g.id}><td data-label="Jenis">{KIND_LABEL[g.kind] ?? g.kind}</td><td className="n" data-label="Hari">{g.days}</td><td className="nowrap" data-label="Mulai">{fmt(g.startsAt)}</td><td className="nowrap" data-label="Berakhir">{fmt(g.endsAt)}</td><td data-label="Status"><span className={`adm-badge ${g.status === "active" ? "ok" : "bad"}`}>{g.status === "active" ? "Aktif" : "Dibatalkan"}</span></td><td className="small muted" data-label="Alasan batal">{g.cancelReason || "–"}</td></tr>
                ))}
                {!detail.grants.length && <tr><td colSpan={6} data-label="" className="adm-table-empty">Belum ada riwayat hak akses.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {more && (() => {
        const account = items.find((item) => item.userId === more.userId);
        if (!account) return null;
        return (
          <>
            <div className="adm-menu-scrim" aria-hidden="true" onClick={() => setMore(null)} />
            <div className="adm-more-menu" role="menu" aria-label={`Aksi lainnya untuk ${account.storeName}`} style={{ top: more.top, left: more.left }}>
              <button type="button" role="menuitem" className="adm-menu-item" onClick={() => { setMore(null); void showDetail(account.userId); }}>{detail?.userId === account.userId ? "Tutup detail" : "Detail"}</button>
              <button type="button" role="menuitem" className="adm-menu-item" disabled={busy} onClick={() => { setMore(null); void toggleDemo(account); }}>{account.isDemo ? "Bukan demo" : "Tandai demo"}</button>
            </div>
          </>
        );
      })()}
      {action && (
        <div className="adm-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setAction(null); }}>
          <div className="adm-modal" role="dialog" aria-modal="true" aria-labelledby="access-dialog-title">
            <div className="adm-modal-head">
              <h2 id="access-dialog-title">{action.mode === "extend" ? "Perpanjang akses" : "Cabut akses"}</h2>
              <button type="button" className="ghost sm" aria-label="Tutup" onClick={() => setAction(null)}>×</button>
            </div>
            <p className="small muted" style={{ margin: "0 0 14px" }}>
              <b style={{ color: "var(--text)" }}>{actionAccount?.storeName ?? "Akun"}</b><br />
              {action.mode === "extend" ? "Hari tambahan ditambahkan ke sisa akses yang masih berjalan." : "Akses langsung dicabut. Data dan riwayat toko tetap aman."}
            </p>
            {error && <div className="adm-alert err" role="alert" style={{ margin: "0 0 12px" }}>{error}</div>}
            <div className="adm-stack">
              {action.mode === "extend" && (
                <label className="adm-field" htmlFor="access-days">Jumlah hari
                  <input id="access-days" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} autoFocus />
                </label>
              )}
              <label className="adm-field" htmlFor="access-reason">Alasan (wajib)
                <input id="access-reason" placeholder={action.mode === "extend" ? "mis. kompensasi gangguan" : "mis. penyalahgunaan"} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus={action.mode === "revoke"} />
              </label>
            </div>
            <div className="adm-modal-actions">
              <button type="button" className="ghost" onClick={() => setAction(null)}>Batal</button>
              <button type="button" className={action.mode === "revoke" ? "danger" : ""} disabled={busy} onClick={() => void submitAction()}>{action.mode === "extend" ? "Perpanjang" : "Cabut akses"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
