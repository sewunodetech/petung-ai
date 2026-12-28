"use client";

import { useState } from "react";
import s from "@/app/(site)/landing/landing.module.css";

interface AppScreenTab {
  id: string;
  label: string;
  src: string;
  alt: string;
}

const APP_SCREENS: AppScreenTab[] = [
  {
    id: "catat",
    label: "Catat Seharian",
    src: "/landing/screens/catat.png",
    alt: "Tampilan asli layar Catat Seharian di aplikasi Sebut AI dengan tombol mikrofon utama dan daftar catatan penjualan hari ini",
  },
  {
    id: "kasir",
    label: "Kasir Suara",
    src: "/landing/screens/kasir.png",
    alt: "Tampilan asli layar Kasir Suara di aplikasi Sebut AI yang mencocokkan ucapan pesanan otomatis ke menu warung",
  },
  {
    id: "struk",
    label: "Foto Struk",
    src: "/landing/screens/struk.png",
    alt: "Tampilan asli layar Foto Struk Belanja di aplikasi Sebut AI untuk mencatat nota belanja pasar dan operasional",
  },
  {
    id: "laporan",
    label: "Laporan",
    src: "/landing/screens/laporan.png",
    alt: "Tampilan asli layar Laporan Warung di aplikasi Sebut AI dengan ringkasan pendapatan, belanja modal, operasional, laba, dan tombol WhatsApp serta Excel",
  },
];

export function VoiceDemoCard() {
  const [activeId, setActiveId] = useState<string>("catat");
  const current = APP_SCREENS.find((x) => x.id === activeId) ?? APP_SCREENS[0];

  return (
    <div className={s.stageWrap}>
      {/* Interactive real-screen selector above the phone */}
      <div className={s.screenSwitcher} role="tablist" aria-label="Pilih tampilan layar asli aplikasi Sebut AI">
        {APP_SCREENS.map((tab) => {
          const active = tab.id === current.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`${s.screenSwitchBtn} ${active ? s.screenSwitchActive : ""}`}
              onClick={() => setActiveId(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className={s.stageCanvas}>
        <div className={s.stageHalo} aria-hidden="true" />

        {/* Subtle tactile floating orbs */}
        <div className={`${s.floatOrb} ${s.floatOrbLeft}`} aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="2" width="6" height="11" rx="3" />
            <path d="M5 10a7 7 0 0 0 14 0" />
            <path d="M12 17v4" />
          </svg>
        </div>
        <div className={`${s.floatOrb} ${s.floatOrbRight}`} aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </div>

        {/* Centered Phone Frame showing REAL Sebut AI app screenshot */}
        <div className={s.phoneFrame} role="tabpanel" aria-label={current.label}>
          <div className={s.phoneScreenReal}>
            <div className={s.phoneStatusBar} aria-hidden="true">
              <span className={s.phoneTime}>12:14</span>
              <span className={s.phoneIsland} />
              <span className={s.phoneSignals}>
                <svg width="15" height="11" viewBox="0 0 18 12" fill="currentColor">
                  <rect x="0" y="7" width="3" height="5" rx="1" />
                  <rect x="4.5" y="5" width="3" height="7" rx="1" />
                  <rect x="9" y="2.5" width="3" height="9.5" rx="1" />
                  <rect x="13.5" y="0" width="3" height="12" rx="1" />
                </svg>
                <svg width="18" height="11" viewBox="0 0 24 12" fill="none">
                  <rect x="1" y="1" width="19" height="10" rx="3" stroke="currentColor" strokeWidth="1.6" />
                  <rect x="3.2" y="3.2" width="13.5" height="5.6" rx="1.4" fill="currentColor" />
                  <path d="M22 4v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
            </div>

            <div className={s.phoneImgViewport}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <picture key={current.id}>
                <source
                  type="image/avif"
                  srcSet={[264, 334, 390].map((w) => `/landing/screens/opt/${current.id}-${w}.avif ${w}w`).join(", ")}
                  sizes="(max-width: 360px) 90vw, 334px"
                />
                <source
                  type="image/webp"
                  srcSet={[264, 334, 390].map((w) => `/landing/screens/opt/${current.id}-${w}.webp ${w}w`).join(", ")}
                  sizes="(max-width: 360px) 90vw, 334px"
                />
                <img
                  src={current.src}
                  alt={current.alt}
                  width={390}
                  height={844}
                  decoding="async"
                  fetchPriority={current.id === "catat" ? "high" : "auto"}
                  className={s.phoneRealImg}
                />
              </picture>
            </div>
          </div>
        </div>

        {/* Left Floating Tilted Card: Real Kasir Suara highlight (clicks to Kasir screen) */}
        <button
          type="button"
          className={`${s.floatCard} ${s.floatCardLeft} ${activeId === "kasir" ? s.floatCardActive : ""}`}
          onClick={() => setActiveId("kasir")}
          aria-label="Lihat layar asli Kasir Suara"
        >
          <div className={s.floatTxTop}>
            <span className={s.floatTxIcon} aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="2" width="6" height="11" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <path d="M12 17v4" />
              </svg>
            </span>
            <div className={s.floatTxHead}>
              <div className={s.floatTxTitleRow}>
                <strong>Kasir Suara</strong>
                <span className={`${s.floatPill} ${s.badgeQris}`}>QRIS</span>
              </div>
              <span className={s.floatTxSub}>6 item · Menu kepilih sendiri</span>
            </div>
          </div>
          <p className={s.floatTxQuote}>“Nasi 2, rendang 1, perkedel 2, kuah gulai 1”</p>
          <div className={s.floatTxFootRow}>
            <span>Total pesanan</span>
            <strong className={s.num}>Rp38.000</strong>
          </div>
        </button>

        {/* Right Floating Tilted Card: Real Laporan Warung summary (clicks to Laporan screen) */}
        <button
          type="button"
          className={`${s.floatCard} ${s.floatCardRight} ${activeId === "laporan" ? s.floatCardActive : ""}`}
          onClick={() => setActiveId("laporan")}
          aria-label="Lihat layar asli Laporan Warung"
        >
          <div className={s.floatSumTop}>
            <span className={s.floatSumAvatar} aria-hidden="true">WP</span>
            <div className={s.floatSumMeta}>
              <strong>Warung Padang</strong>
              <span>155 penjualan tercatat · 7 hari</span>
            </div>
          </div>

          <div className={s.floatSumRow}>
            <div>
              <span className={s.floatSumLabel}>Laba bersih (7 hari)</span>
              <strong className={`${s.floatSumVal} ${s.num}`}>Rp5.930.760</strong>
            </div>
            <span className={s.floatSumBadge}>Laporan</span>
          </div>

          <div className={s.floatSumFoot}>
            <span className={s.num}>Tunai Rp6,28 jt</span>
            <span className={`${s.floatSumGreen} ${s.num}`}>QRIS Rp4,58 jt</span>
          </div>
        </button>
      </div>
    </div>
  );
}
