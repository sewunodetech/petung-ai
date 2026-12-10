import dynamic from "next/dynamic";

export const metadata = { title: "Menu · Petung AI" };

const MenuManager = dynamic(() => import("@/screens/web/MenuManager"));

export default function MenuPage() {
  return <MenuManager />;
}
