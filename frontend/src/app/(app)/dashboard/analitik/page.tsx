import { redirect } from "next/navigation";

/* Old address: analytics now lives in the separate web dashboard. */
export default function OldAnalyticsRedirect() {
  redirect("/analitik");
}
