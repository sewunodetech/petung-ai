/* Petung AI service worker: small app-shell cache, no heavy precache. */
const VERSION = "petung-v4";
const SHELL = ["/", "/owner", "/struk", "/dashboard", "/settings", "/close", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/logo.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never cache API calls to another origin
  // web dashboard + marketing pages live outside the PWA: never serve or cache them here
  if (/^\/(analitik|landing)(\/|$)/.test(url.pathname) || url.pathname === "/dashboard/analitik") return;

  // hashed static assets: cache-first
  if (url.pathname.startsWith("/_next/static/") || /\.(png|svg|webp|avif|woff2)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
    return;
  }

  // pages: network-first, fall back to cached shell when offline
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy));
        return res;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match("/"))),
    );
  }
});
