import dynamic from "next/dynamic";

export const metadata = { title: "Dashboard · Sebut AI" };

const WebDashboard = dynamic(() => import("@/screens/WebDashboard"));

export default function DashboardHome() {
  return <WebDashboard />;
}
