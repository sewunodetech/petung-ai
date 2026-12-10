import { Header } from "@/components/Header";
import { OwnerLazy } from "@/components/Lazy";

export const metadata = { title: "Catat Seharian · Petung AI" };

export default function OwnerPage() {
  return (
    <>
      <Header title="Catat Seharian" sub="Tetap melayani, Petung yang nyatat" />
      <OwnerLazy />
    </>
  );
}
