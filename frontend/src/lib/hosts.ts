/* Host and URL configuration for Sebut AI across www.sebut.id (landing + PWA, default), optional app.sebut.id, and dashboard. */

const DEFAULT_APP_URL = "https://www.sebut.id";
const DEFAULT_LANDING_URL = "https://www.sebut.id";
const DEFAULT_LANDING_HOSTS = ["sebut.id", "www.sebut.id"];
/* Old deployment aliases on the frontend project redirect 301 to www; never use them as the app URL. */
const LEGACY_REDIRECT_HOSTS = new Set(["petung-ai.vercel.app", "petung-ai-dashboard.vercel.app"]);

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

function usableBaseUrl(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(normalizeBaseUrl(raw));
    if (LEGACY_REDIRECT_HOSTS.has(url.hostname.toLowerCase())) return null;
    return normalizeBaseUrl(raw);
  } catch {
    return null;
  }
}

/* Main PWA app URL. Default: www.sebut.id; production sets NEXT_PUBLIC_APP_HOST=app.sebut.id.
 * Direct `process.env.NEXT_PUBLIC_*` reads are inlined by Next into client bundles; tests/proxy
 * can still pass an explicit env object as the second form. */
export function resolveAppUrl(env?: Record<string, string | undefined>): string {
  if (env) return usableBaseUrl(env.NEXT_PUBLIC_APP_URL) || usableBaseUrl(env.NEXT_PUBLIC_APP_HOST) || DEFAULT_APP_URL;
  return usableBaseUrl(process.env.NEXT_PUBLIC_APP_URL) || usableBaseUrl(process.env.NEXT_PUBLIC_APP_HOST) || DEFAULT_APP_URL;
}

export const APP_URL = resolveAppUrl();

export const APP_HOST = APP_URL.replace(/^https?:\/\//i, "").toLowerCase();

export const appUrl = (path = "/") => `${APP_URL}${normalizePath(path) || "/"}`;

/* Public landing page hosts (served at `/` without requiring login). Comma-separated via NEXT_PUBLIC_LANDING_HOST. */
export const LANDING_HOSTS: string[] = (
  process.env.NEXT_PUBLIC_LANDING_HOST?.trim()
    ? process.env.NEXT_PUBLIC_LANDING_HOST.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_LANDING_HOSTS
);

export const LANDING_URL = (
  usableBaseUrl(process.env.NEXT_PUBLIC_LANDING_URL) ||
  (process.env.NEXT_PUBLIC_LANDING_HOST?.trim() ? usableBaseUrl(LANDING_HOSTS[0] || "www.sebut.id") : null) ||
  DEFAULT_LANDING_URL
);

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
  if (LEGACY_REDIRECT_HOSTS.has(url.hostname.toLowerCase()) || url.host.toLowerCase() === host || hostWithoutPort(url.host) === hostWithoutPort(host) || isLandingHost(url.host)) {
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
