/* Web dashboard lives on its own host (e.g. dashboard.example.com), separate from the PWA. */
export const DASHBOARD_HOST = (process.env.NEXT_PUBLIC_DASHBOARD_HOST || "dashboard.localhost:3107").toLowerCase();

const scheme = (host: string) => (/^(localhost|[^:]*\.localhost|127\.)/.test(host) ? "http" : "https");

export function isDashboardHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === DASHBOARD_HOST || h.split(":")[0] === DASHBOARD_HOST.split(":")[0];
}

export const dashboardUrl = (path = "/") => `${scheme(DASHBOARD_HOST)}://${DASHBOARD_HOST}${path}`;

/* Main PWA host = dashboard host without its first label, unless set explicitly. */
export const APP_HOST = (process.env.NEXT_PUBLIC_APP_HOST || DASHBOARD_HOST.replace(/^[^.]+\./, "")).toLowerCase();
export const appUrl = (path = "/") => `${scheme(APP_HOST)}://${APP_HOST}${path}`;
