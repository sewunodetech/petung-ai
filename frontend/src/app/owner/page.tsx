import { Header } from "@/components/Header";
import { OwnerLazy } from "@/components/Lazy";

export const metadata = { title: "Mode Owner Sibuk · Petung AI" };

export default function OwnerPage() {
  return (
    <>
      <Header title="Mode Owner Sibuk" sub="Tetap melayani, Petung yang nyatat" />
      <OwnerLazy />
    </>
  );
}
