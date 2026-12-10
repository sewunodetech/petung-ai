"use client";
import dynamic from "next/dynamic";

const loading = () => <div className="skeleton" aria-label="Memuat" />;

/* Each heavy screen (voice, camera, charts) is split into its own chunk and loaded client-side only. */
export const KasirLazy = dynamic(() => import("@/screens/Kasir"), { ssr: false, loading });
export const OwnerLazy = dynamic(() => import("@/screens/Owner"), { ssr: false, loading });
export const StrukLazy = dynamic(() => import("@/screens/Struk"), { ssr: false, loading });
export const DashboardLazy = dynamic(() => import("@/screens/Dashboard"), { ssr: false, loading });
export const AnalyticsLazy = dynamic(() => import("@/screens/Analytics"), { ssr: false, loading });
