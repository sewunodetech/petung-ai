import { Header } from "@/components/Header";
import { KasirLazy } from "@/components/Lazy";

export default function KasirPage() {
  return (
    <>
      <Header title="Kasir Suara" sub="Sebut pesanan, menu kepilih sendiri" />
      <KasirLazy />
    </>
  );
}
