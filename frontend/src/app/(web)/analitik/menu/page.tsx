import dynamic from "next/dynamic";

export const metadata = { title: "Menu · Sebut AI" };

const MenuManager = dynamic(() => import("@/screens/web/MenuManager"));

export default function MenuPage() {
  return <MenuManager />;
}
