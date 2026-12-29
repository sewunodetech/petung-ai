"use client";

import { useRouter } from "next/navigation";
import { BrandLockup } from "./BrandLockup";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { MENU_PRESETS } from "@/lib/menu";
import { DEFAULT_PROFILE, getStoreProfile, hydrateProfileFromServer, profilePayload, saveCatalog, saveStoreProfile, type StoreProfile } from "@/lib/store";
import { useVoucherGate } from "./AccessGate";
import { afterHydrationAction, initialOnboardingAction, petungStateForAction } from "@/lib/onboarding-gate";

const TIMING = { splash: 500 } as const;

type Stage = "splash" | "setup" | "done";

export function OnboardingGate() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("splash");
  const [profile, setProfile] = useState<StoreProfile>(DEFAULT_PROFILE);
  const [presetId, setPresetId] = useState<string>(MENU_PRESETS[0].id);
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const { access, loaded } = useVoucherGate();

  const skippedForNoAccessRef = useRef(false);

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    let timer: number | undefined;
    const wasSkipped = skippedForNoAccessRef.current;
    const setGateState = (action: "done" | "setup") => {
      document.documentElement.dataset.petungState = petungStateForAction(action);
    };
    const showSetup = (immediate: boolean) => {
      setGateState("setup");
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (immediate || reduced) { setStage("setup"); return; }
      setStage("splash");
      timer = window.setTimeout(() => { if (!cancelled) setStage("setup"); }, TIMING.splash);
    };
    const markDone = () => {
      setGateState("done");
      setStage("done");
    };
    const stored = getStoreProfile();
    setProfile(stored);
    const action = initialOnboardingAction({ loaded, accessStatus: access?.status, storedComplete: stored.onboardingComplete });
    if (action === "done") {
      if (access?.status === "none") skippedForNoAccessRef.current = true;
      markDone();
      return;
    }
    // Fresh PWA/browser storage (e.g. iOS standalone): share one profile request with Header.
    void hydrateProfileFromServer(api.getProfile, api.saveProfile).then(() => {
      if (cancelled) return;
      const updated = getStoreProfile();
      setProfile(updated);
      if (afterHydrationAction(updated) === "done") {
        markDone();
        return;
      }
      showSetup(wasSkipped);
    }).catch(() => { if (!cancelled) showSetup(wasSkipped); });
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [loaded, access?.status]);

  if (stage === "done") return null;

  const finish = (name: string, applyPreset: boolean) => {
    const next = { ...profile, name, onboardingComplete: true, completedAt: new Date().toISOString() };
    saveStoreProfile(next);
    void api.saveProfile(profilePayload(next)).catch(() => undefined);
    if (applyPreset) {
      const preset = MENU_PRESETS.find((p) => p.id === presetId);
      if (preset) {
        const items = preset.items.map((item) => ({ ...item, aliases: [...item.aliases], active: true }));
        saveCatalog(items);
        void api.saveMenu(items).catch(() => undefined);
      }
    }
    document.documentElement.dataset.petungState = petungStateForAction("done");
    setError("");
    setStage("done");
    router.replace("/kasir");
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const name = profile.name.trim();
    if (!name) {
      setError("Isi nama toko, atau tekan Lewati dulu.");
      nameRef.current?.focus();
      return;
    }
    finish(name, true);
  };

  return (
    <div className={`first-launch is-${stage}`} role={stage === "setup" ? "dialog" : undefined} aria-modal={stage === "setup" ? "true" : undefined} aria-labelledby={stage === "setup" ? "onboarding-title" : undefined}>
      {stage === "splash" ? (
        <div className="splash-screen" aria-label="Sebut sedang dibuka">
          <BrandLockup className="splash-logo" />
          <p>Pembukuan warung, cukup bicara.</p>
        </div>
      ) : (
        <section className="onboarding-screen">
          <div className="onboarding-brand" aria-hidden="true">
            <BrandLockup />
          </div>
          <div className="onboarding-copy">
            <span className="eyebrow">Penyiapan singkat</span>
            <h1 id="onboarding-title">Kenalkan warungmu</h1>
            <p className="muted">Cukup 10 detik, semua bisa diubah kapan saja dari Pengaturan.</p>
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
            <div>
              <span className="field-label">Jenis usaha (menu awal)</span>
              <div className="chip-row">
                {MENU_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip ${presetId === preset.id ? "on" : ""}`}
                    onClick={() => setPresetId(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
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
              <p className="small muted onboarding-hint">Boleh melewati tengah malam, misalnya 18.00 sampai 02.00.</p>
            </fieldset>
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn btn-primary btn-block" type="submit">Simpan & buka Kasir</button>
              <button className="btn btn-ghost btn-block" type="button" onClick={() => finish(profile.name.trim() || "Warung Saya", false)}>Lewati dulu, langsung coba</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
