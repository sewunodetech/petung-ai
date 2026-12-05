import { Header } from "@/components/Header";
import Settings from "@/screens/Settings";

export const metadata = { title: "Pengaturan · Petung AI" };

export default function SettingsPage() {
  return (
    <>
      <Header title="Pengaturan" sub="Profil, jam usaha, dan katalog menu" />
      <Settings />
    </>
  );
}
