import dynamic from "next/dynamic";

export const metadata = { title: "Dashboard · Petung AI" };

const WebDashboard = dynamic(() => import("@/screens/WebDashboard"));

export default function DashboardHome() {
  return <WebDashboard />;
}
