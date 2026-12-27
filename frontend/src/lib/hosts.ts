/* Host and URL configuration for Sebut AI across sebut.id (landing), app.sebut.id (PWA), and dashboard. */

const DEFAULT_APP_URL = "https://app.sebut.id";
const DEFAULT_LANDING_URL = "https://sebut.id";
const DEFAULT_LANDING_HOSTS = ["sebut.id", "www.sebut.id"];

const scheme = (host: string) => (/^(localhost|[^:]*\.localhost|127\.)/.test(host) ? "http" : "https");

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${scheme(trimmed)}://${trimmed}`;
}

function normalizePath(path: string): string {
  if (!path || path === "/") return "";
  return path.startsWith("/") ? path : `/${path}`;
}

function hostWithoutPort(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "");
}

/* Main PWA app URL. Override easily with NEXT_PUBLIC_APP_URL (full URL) or NEXT_PUBLIC_APP_HOST (host[:port]). */
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL?.trim()
  ? normalizeBaseUrl(process.env.NEXT_PUBLIC_APP_URL)
  : process.env.NEXT_PUBLIC_APP_HOST?.trim()
    ? normalizeBaseUrl(process.env.NEXT_PUBLIC_APP_HOST)
    : DEFAULT_APP_URL;

export const APP_HOST = APP_URL.replace(/^https?:\/\//i, "").toLowerCase();

export const appUrl = (path = "/") => `${APP_URL}${normalizePath(path) || "/"}`;

/* Public landing page hosts (served at `/` without requiring login). Comma-separated via NEXT_PUBLIC_LANDING_HOST. */
export const LANDING_HOSTS: string[] = (
  process.env.NEXT_PUBLIC_LANDING_HOST?.trim()
    ? process.env.NEXT_PUBLIC_LANDING_HOST.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_LANDING_HOSTS
);

export const LANDING_URL = process.env.NEXT_PUBLIC_LANDING_URL?.trim()
  ? normalizeBaseUrl(process.env.NEXT_PUBLIC_LANDING_URL)
  : process.env.NEXT_PUBLIC_LANDING_HOST?.trim()
    ? normalizeBaseUrl(LANDING_HOSTS[0] || "sebut.id")
    : DEFAULT_LANDING_URL;

export const landingUrl = (path = "/") => `${LANDING_URL}${normalizePath(path) || "/"}`;

export function isLandingHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  const bare = hostWithoutPort(h);
  return LANDING_HOSTS.some((target) => h === target || bare === hostWithoutPort(target));
}

/* Never bounce a landing-host request back to itself (or to another landing host): that is a redirect loop. */
export function safeRedirectTarget(target: string, currentHost: string | null | undefined): string | null {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  const host = currentHost?.trim().toLowerCase();
  if (!host) return url.toString();
  if (url.host.toLowerCase() === host || hostWithoutPort(url.host) === hostWithoutPort(host) || isLandingHost(url.host)) {
    return null;
  }
  return url.toString();
}

/* Web dashboard host (analytics), separate from the PWA. Host[:port], no scheme. */
export const DASHBOARD_HOST = (
  process.env.NEXT_PUBLIC_DASHBOARD_HOST?.trim() ||
  (process.env.NODE_ENV === "production" ? "dashboard.sebut.id" : "dashboard.localhost:3107")
).toLowerCase();

export function isDashboardHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  return h === DASHBOARD_HOST || hostWithoutPort(h) === hostWithoutPort(DASHBOARD_HOST);
}

export const dashboardUrl = (path = "/") => `${scheme(DASHBOARD_HOST)}://${DASHBOARD_HOST}${normalizePath(path) || "/"}`;
