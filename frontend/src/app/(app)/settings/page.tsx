import { Header } from "@/components/Header";
import Settings from "@/screens/Settings";

export const metadata = { title: "Pengaturan · Sebut AI" };

export default function SettingsPage() {
  return (
    <>
      <Header title="Pengaturan" sub="Akses, profil, jam usaha, dan katalog menu" />
      <Settings />
    </>
  );
}
