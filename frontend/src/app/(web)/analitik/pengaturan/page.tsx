import dynamic from "next/dynamic";

export const metadata = { title: "Pengaturan · Petung AI" };

const StoreSettings = dynamic(() => import("@/screens/web/StoreSettings"));

export default function PengaturanPage() {
  return <StoreSettings />;
}
