"use client";
import { useEffect } from "react";
import { isDashboardHost } from "@/lib/hosts";

export function SwRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (isDashboardHost(location.host)) {
      // dashboard host is not the PWA: drop any worker that may have been installed here
      navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
      return;
    }
    if (process.env.NODE_ENV === "production") {
      const reg = () => navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
        .then((registration) => registration.update().catch(() => undefined))
        .catch(() => {});
      if (document.readyState === "complete") reg();
      else window.addEventListener("load", reg, { once: true });
    }
  }, []);
  return null;
}
