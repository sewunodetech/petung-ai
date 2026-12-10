import { redirect } from "next/navigation";
import { dashboardUrl } from "@/lib/hosts";

/* Old address: analytics now lives on the dashboard host (proxy.ts normally redirects first). */
export default function OldAnalyticsRedirect() {
  redirect(dashboardUrl("/"));
}
