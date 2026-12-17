import { Header } from "@/components/Header";
import { OwnerLazy } from "@/components/Lazy";

export const metadata = { title: "Catat Seharian · Sebut AI" };

export default function OwnerPage() {
  return (
    <>
      <Header title="Catat Seharian" sub="Tetap melayani, Sebut yang nyatat" />
      <OwnerLazy />
    </>
  );
}
