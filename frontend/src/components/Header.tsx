"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { getStoreProfile, hydrateProfileFromServer, subscribeStore } from "@/lib/store";

export function Header({ title, sub }: { title: string; sub: string }) {
  const [storeName, setStoreName] = useState("Warung");
  useEffect(() => {
    const refresh = () => setStoreName(getStoreProfile().name || "Warung");
    refresh();
    void hydrateProfileFromServer(api.getProfile, api.saveProfile);
    return subscribeStore(refresh);
  }, []);
  return (
    <header className="top">
      <div className="top-bar">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo" src="/logo.svg" alt="Petung" width={85} height={28} />
        <div className="row" style={{ gap: 6 }}>
          <span className="brand-chip">{storeName}</span>
          <Link className="icon-btn settings-link" href="/settings" aria-label="Buka pengaturan">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
            </svg>
          </Link>
        </div>
      </div>
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
    </header>
  );
}
