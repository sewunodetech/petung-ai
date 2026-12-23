"use client";

import { useEffect, useId, useRef, useState } from "react";
import s from "@/app/(site)/landing/landing.module.css";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

interface PwaInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  installed: boolean;
  standalone: boolean;
  ios: boolean;
}

const listeners = new Set<() => void>();
let initialized = false;
let snapshot: PwaInstallSnapshot = {
  deferredPrompt: null,
  installed: false,
  standalone: false,
  ios: false,
};

function emit() {
  listeners.forEach((fn) => fn());
}

function detectIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isTouchMac = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || isTouchMac;
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true;
}

function ensurePwaListeners() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  snapshot = {
    ...snapshot,
    standalone: detectStandalone(),
    ios: detectIos(),
  };

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    snapshot = { ...snapshot, deferredPrompt: event as BeforeInstallPromptEvent };
    emit();
  });

  window.addEventListener("appinstalled", () => {
    snapshot = { ...snapshot, deferredPrompt: null, installed: true };
    emit();
  });

  const mql = window.matchMedia?.("(display-mode: standalone)");
  mql?.addEventListener?.("change", (ev) => {
    snapshot = { ...snapshot, standalone: ev.matches };
    emit();
  });
}

function usePwaInstall() {
  const [state, setState] = useState<PwaInstallSnapshot>(snapshot);

  useEffect(() => {
    ensurePwaListeners();
    setState(snapshot);
    const onUpdate = () => setState({ ...snapshot });
    listeners.add(onUpdate);
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  return state;
}

export interface InstallAppButtonProps {
  appHref: string;
  variant?: "primary" | "nav" | "light";
  label?: string;
  installedLabel?: string;
  className?: string;
}

export function InstallAppButton({
  appHref,
  variant = "primary",
  label = "Pasang Aplikasi",
  installedLabel = "Buka Aplikasi",
  className = "",
}: InstallAppButtonProps) {
  const { deferredPrompt, installed, standalone, ios } = usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!guideOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setGuideOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guideOpen]);

  const variantClass =
    variant === "nav" ? s.navCta : variant === "light" ? s.ctaLight : s.cta;
  const fullClass = `${variantClass} ${className}`.trim();

  if (installed || standalone) {
    return (
      <a className={fullClass} href={appHref}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14" />
          <path d="m13 5 7 7-7 7" />
        </svg>
        <span>{installedLabel}</span>
      </a>
    );
  }

  async function handleClick() {
    if (deferredPrompt) {
      setPrompting(true);
      setStatusMessage(null);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === "accepted") {
          snapshot = { ...snapshot, deferredPrompt: null, installed: true };
          emit();
        } else {
          setStatusMessage("Pemasangan dibatalkan. Kamu tetap bisa buka langsung di browser.");
        }
      } catch {
        setGuideOpen(true);
      } finally {
        setPrompting(false);
      }
      return;
    }
    setGuideOpen(true);
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={fullClass}
        onClick={handleClick}
        disabled={prompting}
        aria-busy={prompting || undefined}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M5 21h14" />
        </svg>
        <span>{prompting ? "Menyiapkan…" : label}</span>
      </button>

      {statusMessage && (
        <span className={s.srOnly} role="status" aria-live="polite">
          {statusMessage}
        </span>
      )}

      {guideOpen && (
        <div
          className={s.modalBackdrop}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setGuideOpen(false);
              triggerRef.current?.focus();
            }
          }}
        >
          <div className={s.modalCard} role="dialog" aria-modal="true" aria-labelledby={titleId}>
            <div className={s.modalHead}>
              <div className={s.modalBadge}>Pasang di HP atau Desktop</div>
              <button
                ref={closeBtnRef}
                type="button"
                className={s.modalClose}
                aria-label="Tutup panduan pasang aplikasi"
                onClick={() => {
                  setGuideOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <h3 id={titleId} className={s.modalTitle}>
              {ios ? "Pasang Sebut AI di iPhone / iPad" : "Pasang Sebut AI ke Layar Utama"}
            </h3>

            {ios ? (
              <>
                <p className={s.modalLead}>
                  Safari di iOS tidak menampilkan tombol pasang otomatis. Ikuti 3 langkah cepat ini supaya ikon Sebut langsung ada di layar utama HP:
                </p>
                <ol className={s.modalSteps}>
                  <li>
                    <span className={s.modalStepNum}>1</span>
                    <span>Ketuk ikon <strong>Bagikan</strong> (kotak dengan panah ke atas) di bagian bawah Safari.</span>
                  </li>
                  <li>
                    <span className={s.modalStepNum}>2</span>
                    <span>Geser ke bawah lalu pilih <strong>Tambahkan ke Layar Utama</strong> (<em>Add to Home Screen</em>).</span>
                  </li>
                  <li>
                    <span className={s.modalStepNum}>3</span>
                    <span>Ketuk <strong>Tambah</strong> — Sebut AI langsung siap dibuka satu ketukan seperti aplikasi biasa.</span>
                  </li>
                </ol>
              </>
            ) : (
              <>
                <p className={s.modalLead}>
                  Jendela pasang otomatis belum muncul di browser ini (biasanya karena Sebut sudah terpasang, atau browser memakai menu pasang manual).
                </p>
                <ol className={s.modalSteps}>
                  <li>
                    <span className={s.modalStepNum}>1</span>
                    <span>Di <strong>Chrome Android</strong>, ketuk menu <strong>⋮</strong> di pojok kanan atas lalu pilih <strong>Pasang aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.</span>
                  </li>
                  <li>
                    <span className={s.modalStepNum}>2</span>
                    <span>Di <strong>Chrome / Edge Desktop</strong>, klik ikon <strong>Pasang</strong> di ujung kanan bilah alamat.</span>
                  </li>
                  <li>
                    <span className={s.modalStepNum}>3</span>
                    <span>Mau langsung pakai sekarang tanpa pasang dulu? Langsung buka aplikasi web di bawah.</span>
                  </li>
                </ol>
              </>
            )}

            <div className={s.modalActions}>
              <a className={`${s.cta} ${s.modalPrimary}`} href={appHref}>
                Buka Aplikasi ({appHref.replace(/^https?:\/\//, "").replace(/\/$/, "")})
              </a>
              <button
                type="button"
                className={s.modalSecondary}
                onClick={() => {
                  setGuideOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                Nanti saja
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
