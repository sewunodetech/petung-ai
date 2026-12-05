"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DEFAULT_PROFILE, getStoreProfile, saveStoreProfile, type StoreProfile } from "@/lib/store";

export function OnboardingGate() {
  const [loaded, setLoaded] = useState(false);
  const [profile, setProfile] = useState<StoreProfile>(DEFAULT_PROFILE);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setProfile(getStoreProfile());
    setLoaded(true);
  }, []);

  if (!loaded || profile.onboardingComplete) return null;

  const finish = (next: StoreProfile) => {
    saveStoreProfile({ ...next, onboardingComplete: true, completedAt: new Date().toISOString() });
    setProfile({ ...next, onboardingComplete: true });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile.name.trim()) {
      setError("Nama toko perlu diisi.");
      return;
    }
    saveStoreProfile({ ...profile, name: profile.name.trim(), onboardingComplete: true, completedAt: new Date().toISOString() });
    setError("");
    setSaved(true);
  };

  if (saved) {
    return (
      <div className="onboarding-layer" role="dialog" aria-modal="true" aria-labelledby="onboarding-done-title">
        <section className="onboarding-card stack">
          <span className="eyebrow">Siap dipakai</span>
          <h1 id="onboarding-done-title">{profile.name} sudah terpasang</h1>
          <p className="muted">Menu contoh masih ditandai sebagai demo. Atur nama dan harga menu awal sebelum mulai mencatat penjualan asli.</p>
          <Link className="btn btn-primary btn-block" href="/settings" onClick={() => finish(profile)}>Atur menu awal</Link>
          <button className="btn btn-ghost btn-block" type="button" onClick={() => finish(profile)}>Mulai dulu</button>
        </section>
      </div>
    );
  }

  return (
    <div className="onboarding-layer" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <section className="onboarding-card stack">
        <div>
          <span className="eyebrow">Penyiapan singkat</span>
          <h1 id="onboarding-title">Kenalkan warungmu</h1>
          <p className="muted">Cukup nama dan jam usaha. Semua riwayat yang sudah ada tetap aman.</p>
        </div>
        <form className="stack" onSubmit={submit} noValidate>
          <label className="field-label" htmlFor="store-name">Nama toko</label>
          <input
            id="store-name" className="field" type="text" autoComplete="organization" placeholder="Contoh: Warung Bu Sari"
            value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })}
            aria-invalid={Boolean(error)} aria-describedby={error ? "store-name-error" : undefined}
          />
          {error && <p id="store-name-error" className="field-error">{error}</p>}
          <div className="form-grid">
            <div>
              <label className="field-label" htmlFor="opening-time">Buka</label>
              <input id="opening-time" className="field" type="time" value={profile.openingTime} onChange={(event) => setProfile({ ...profile, openingTime: event.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor="closing-time">Tutup</label>
              <input id="closing-time" className="field" type="time" value={profile.closingTime} onChange={(event) => setProfile({ ...profile, closingTime: event.target.value })} />
            </div>
          </div>
          <p className="small muted">Jam tutup boleh lewat tengah malam, misalnya 18.00–02.00.</p>
          <button className="btn btn-primary btn-block" type="submit">Simpan & lanjut</button>
          <button className="btn btn-ghost btn-block" type="button" onClick={() => finish({ ...profile, name: profile.name.trim() || "Warung Saya" })}>
            Sudah pernah pakai Petung · lanjut dulu
          </button>
        </form>
      </section>
    </div>
  );
}
