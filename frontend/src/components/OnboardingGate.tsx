"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_PROFILE, getStoreProfile, saveStoreProfile, type StoreProfile } from "@/lib/store";

/* ─────────────────────────────────────────────────────────
 * FIRST LAUNCH STORYBOARD
 *
 *    0ms   logo is visible immediately; app chrome stays hidden
 *  120ms   logo mark settles into place
 *  900ms   setup screen replaces splash (fresh stores only)
 * reduced  setup screen appears immediately with no transition
 * ───────────────────────────────────────────────────────── */
const TIMING = { splash: 900 } as const;

type Stage = "splash" | "setup" | "done";

export function OnboardingGate() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("splash");
  const [profile, setProfile] = useState<StoreProfile>(DEFAULT_PROFILE);
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const stored = getStoreProfile();
    setProfile(stored);
    if (stored.onboardingComplete) {
      setStage("done");
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setStage("setup");
      return;
    }
    const timer = window.setTimeout(() => setStage("setup"), TIMING.splash);
    return () => window.clearTimeout(timer);
  }, []);

  if (stage === "done") return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const name = profile.name.trim();
    if (!name) {
      setError("Nama toko perlu diisi.");
      nameRef.current?.focus();
      return;
    }
    const next = { ...profile, name, onboardingComplete: true, completedAt: new Date().toISOString() };
    saveStoreProfile(next);
    document.documentElement.dataset.petungState = "configured";
    setError("");
    setStage("done");
    router.replace("/");
  };

  return (
    <div className={`first-launch is-${stage}`} role={stage === "setup" ? "dialog" : undefined} aria-modal={stage === "setup" ? "true" : undefined} aria-labelledby={stage === "setup" ? "onboarding-title" : undefined}>
      {stage === "splash" ? (
        <div className="splash-screen" aria-label="Petung sedang dibuka">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="splash-logo" src="/logo.svg" alt="Petung" width={218} height={72} />
          <p>Pembukuan warung, cukup bicara.</p>
        </div>
      ) : (
        <section className="onboarding-screen">
          <div className="onboarding-brand" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="" width={116} height={38} />
          </div>
          <div className="onboarding-copy">
            <span className="eyebrow">Penyiapan singkat</span>
            <h1 id="onboarding-title">Kenalkan warungmu</h1>
            <p className="muted">Nama dan jam usaha membantu Petung menutup laporan di hari yang tepat. Riwayat lama tetap aman.</p>
          </div>
          <form className="stack onboarding-form" onSubmit={submit} noValidate>
            <div>
              <label className="field-label" htmlFor="store-name">Nama toko</label>
              <input
                ref={nameRef} id="store-name" className="field" type="text" autoComplete="organization" spellCheck={false}
                placeholder="Contoh: Warung Bu Sari" value={profile.name}
                onChange={(event) => setProfile({ ...profile, name: event.target.value })}
                aria-invalid={Boolean(error)} aria-describedby={error ? "store-name-error" : "store-name-hint"}
              />
              {error ? <p id="store-name-error" className="field-error">{error}</p> : <p id="store-name-hint" className="small muted onboarding-hint">Bisa diubah lagi dari Pengaturan.</p>}
            </div>
            <fieldset className="onboarding-hours">
              <legend className="field-label">Jam usaha</legend>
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
              <p className="small muted onboarding-hint">Boleh melewati tengah malam, misalnya 18.00–02.00.</p>
            </fieldset>
            <button className="btn btn-primary btn-block" type="submit">Simpan & buka Kasir</button>
          </form>
        </section>
      )}
    </div>
  );
}
