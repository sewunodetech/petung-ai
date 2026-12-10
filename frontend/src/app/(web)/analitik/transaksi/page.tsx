import { Suspense } from "react";
import dynamic from "next/dynamic";

export const metadata = { title: "Transaksi · Petung AI" };

const Transactions = dynamic(() => import("@/screens/web/Transactions"));

export default function TransaksiPage() {
  return <Suspense><Transactions /></Suspense>;
}
