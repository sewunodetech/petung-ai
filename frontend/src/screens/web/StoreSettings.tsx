"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatWhatsAppPhone, getStoreProfile, profilePayload, saveStoreProfile, type StoreProfile } from "@/lib/store";
import { appUrl } from "@/lib/hosts";
import { Icon } from "@/components/web/icons";
import { useActiveStoreId } from "@/lib/active-store";
import { DEFAULT_STORE_ID, type Store } from "@/lib/api";
import { STORES_CHANGED } from "@/components/web/Sidebar";

export default function StoreSettings() {
  const id = useActiveStoreId();
  if (id === null) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 300 }} />;
  return id === DEFAULT_STORE_ID ? <DefaultStoreSettings /> : <OtherStoreSettings key={id} id={id} />;
}

function OtherStoreSettings({ id }: { id: string }) {
  const [st, setSt] = useState<Store | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.listStores().then((l) => setSt(l.find((x) => x.id === id) ?? null)).catch((e: Error) => setMsg({ ok: false, text: e.message })); }, [id]);
  if (!st) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 300 }} />;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { setSt(await api.updateStore(id, { name: st.name, city: st.city, openingTime: st.openingTime, closingTime: st.closingTime })); window.dispatchEvent(new Event(STORES_CHANGED)); setMsg({ ok: true, text: "Profil warung tersimpan." }); }
    catch (x) { setMsg({ ok: false, text: `Gagal menyimpan: ${(x as Error).message}` }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <header className="wd-card wd-head"><div><h1>Pengaturan</h1><p>Profil warung <b>{st.name}</b></p></div></header>
      <form className="wd-card wd-form" onSubmit={submit}>
        <h2>Profil & jam usaha</h2>
        <label className="wd-field"><span>Nama warung</span><input required maxLength={100} value={st.name} onChange={(e) => setSt({ ...st, name: e.target.value })} /></label>
        <label className="wd-field"><span>Kota</span><input maxLength={80} value={st.city} onChange={(e) => setSt({ ...st, city: e.target.value })} /></label>
        <div className="wd-row2">
          <label className="wd-field"><span>Jam buka</span><input type="time" required value={st.openingTime} onChange={(e) => setSt({ ...st, openingTime: e.target.value })} /></label>
          <label className="wd-field"><span>Jam tutup</span><input type="time" required value={st.closingTime} onChange={(e) => setSt({ ...st, closingTime: e.target.value })} /></label>
        </div>
        <div className="wd-actions"><button className="wd-btn primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button></div>
        {msg && <p role="status" className={msg.ok ? "wd-msg" : "wd-err"}>{msg.text}</p>}
        <p className="wd-pop-note">Aplikasi kasir (PWA) masih mencatat ke warung utama. Data, menu, dan WhatsApp per warung menyusul bersama login multi-warung.</p>
      </form>
    </>
  );
}

function DefaultStoreSettings() {
  const [p, setP] = useState<StoreProfile | null>(null);
  const [state, setState] = useState<{ kind: "" | "ok" | "err" | "info"; text: string }>({ kind: "", text: "" });
  const [busy, setBusy] = useState(false);

  const load = () => {
    // always read the server copy: this host's localStorage is separate from the PWA's
    api.getProfile()
      .then((r) => {
        const local = getStoreProfile();
        if (r) { const { updatedAt, ...rest } = r; const next = { ...local, ...rest }; saveStoreProfile(next); setP(next); window.dispatchEvent(new Event(STORES_CHANGED)); setState({ kind: "info", text: `Terakhir disimpan ${new Date(updatedAt).toLocaleString("id-ID")}` }); }
        else { setP(local); setState({ kind: "info", text: "Profil belum pernah disimpan ke server. Simpan sekali agar aplikasi dan dashboard sama." }); }
      })
      .catch((e: Error) => { setP(getStoreProfile()); setState({ kind: "err", text: `Gagal memuat dari server: ${e.message}` }); });
  };
  useEffect(load, []);

  if (!p) return <div className="wd-card skeleton" aria-label="Memuat" style={{ minHeight: 300 }} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!p.name.trim()) { setState({ kind: "err", text: "Nama toko wajib diisi." }); return; }
    const next = { ...p, name: p.name.trim(), whatsappNumber: (p.whatsappNumber ?? "").trim(), onboardingComplete: true };
    setBusy(true);
    try {
      await api.saveProfile(profilePayload(next));
      saveStoreProfile(next); setP(next); window.dispatchEvent(new Event(STORES_CHANGED));
      setState({ kind: "ok", text: "Tersimpan. Aplikasi kasir memakai profil ini saat dibuka berikutnya." });
    } catch (err) { setState({ kind: "err", text: `Gagal menyimpan: ${(err as Error).message}` }); }
    finally { setBusy(false); }
  };
  const wa = formatWhatsAppPhone(p.whatsappNumber);

  return (
    <>
      <header className="wd-card wd-head"><div><h1>Pengaturan</h1><p>Profil toko & jam usaha, dipakai juga oleh aplikasi kasir</p></div></header>
      <div className="wd-two">
        <form className="wd-card wd-form" onSubmit={submit} aria-labelledby="prof-h">
          <h2 id="prof-h">Profil & jam usaha</h2>
          <p className="wd-pop-note">Jam usaha menentukan tanggal usaha dan kapan draf Tutup Hari siap.</p>
          <label className="wd-field"><span>Nama toko</span><input required maxLength={100} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label>
          <div className="wd-row2">
            <label className="wd-field"><span>Jam buka</span><input type="time" required value={p.openingTime} onChange={(e) => setP({ ...p, openingTime: e.target.value })} /></label>
            <label className="wd-field"><span>Jam tutup</span><input type="time" required value={p.closingTime} onChange={(e) => setP({ ...p, closingTime: e.target.value })} /></label>
          </div>
          <label className="wd-field"><span>WhatsApp penerima ringkasan</span><input inputMode="tel" maxLength={30} placeholder="0812…" value={p.whatsappNumber ?? ""} onChange={(e) => setP({ ...p, whatsappNumber: e.target.value })} /></label>
          {wa && <small className="wd-pop-note">Dikirim ke wa.me/{wa}</small>}
          <div className="wd-actions"><button className="wd-btn primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button></div>
          {state.text && <p role="status" className={state.kind === "err" ? "wd-err" : state.kind === "ok" ? "wd-msg" : "wd-pop-note"}>{state.text}</p>}
        </form>
        <section className="wd-card wd-form" aria-labelledby="more-h">
          <h2 id="more-h">Lainnya</h2>
          <Link className="wd-tile-link" href="/menu"><Icon name="bowl" />Kelola menu & harga<Icon name="arrow" size={16} /></Link>
          <a className="wd-tile-link" href={appUrl("/settings")}><Icon name="gear" />Pengaturan perangkat (mode pengembang, template menu)<Icon name="external" size={16} /></a>
          <Link className="wd-tile-link" href="/bantuan"><Icon name="help" />Bantuan & FAQ<Icon name="arrow" size={16} /></Link>
        </section>
      </div>
    </>
  );
}
