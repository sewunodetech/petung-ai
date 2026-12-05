import { Header } from "@/components/Header";
import { StrukLazy } from "@/components/Lazy";

export const metadata = { title: "Foto Struk Belanja · Petung AI" };

export default function StrukPage() {
  return (
    <>
      <Header title="Foto Struk Belanja" sub="Foto notanya, beres dicatat" />
      <StrukLazy />
    </>
  );
}
