import { Suspense } from "react";
import dynamic from "next/dynamic";

export const metadata = { title: "Ringkasan · Sebut AI" };

const Summary = dynamic(() => import("@/screens/web/Summary"));

export default function RingkasanPage() {
  return <Suspense><Summary /></Suspense>;
}
