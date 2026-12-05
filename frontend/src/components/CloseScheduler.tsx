"use client";

import { useEffect } from "react";
import { ensureCloseDraft } from "@/lib/closing";

export function CloseScheduler() {
  useEffect(() => {
    const check = () => ensureCloseDraft(new Date());
    check();
    const timer = window.setInterval(check, 30_000);
    const visible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  return null;
}
