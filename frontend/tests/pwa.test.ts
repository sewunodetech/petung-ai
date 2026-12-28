import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";

const root = path.join(import.meta.dirname, "..");
const swSource = readFileSync(path.join(root, "public/sw.js"), "utf8");

test("PWA manifest starts on /kasir while keeping id and scope stable", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "public/manifest.webmanifest"), "utf8"));
  assert.equal(manifest.start_url, "/kasir");
  assert.equal(manifest.id, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
});

function loadServiceWorker() {
  const listeners = new Map<string, (event: any) => void>();
  const caches = new Map<string, Map<string, Response>>();
  const cacheFor = (name: string) => {
    if (!caches.has(name)) caches.set(name, new Map());
    const store = caches.get(name)!;
    return {
      add: async (url: string) => { store.set(url, new Response("asset")); },
      put: async (req: { url?: string } | string, res: Response) => { store.set(typeof req === "string" ? req : String(req.url), res); },
    };
  };
  const cachesApi = {
    open: async (name: string) => cacheFor(name),
    keys: async () => [...caches.keys()],
    delete: async (name: string) => caches.delete(name),
    match: async () => undefined,
  };
  const context = {
    self: {
      location: { origin: "https://www.sebut.id" },
      addEventListener: (type: string, fn: (event: any) => void) => listeners.set(type, fn),
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: cachesApi,
    fetch: async () => new Response("live"),
    URL,
    Response,
    Promise,
  };
  vm.runInNewContext(swSource, context, { filename: "sw.js" });
  return { listeners, caches };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("service worker ignores navigations and API requests, caches only static assets, and drops old caches", async () => {
  const { listeners, caches } = loadServiceWorker();
  let waited: Promise<unknown> | undefined;
  listeners.get("install")!({ waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
  await flush();
  assert.ok(caches.has("sebut-v7"));
  assert.equal(caches.get("sebut-v7")!.size, 5, "only the public static assets are precached");

  caches.set("sebut-v6", new Map([["/kasir", new Response("old shell")]]));
  listeners.get("activate")!({ waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
  await flush();
  assert.equal(caches.has("sebut-v6"), false, "old cache is deleted on activate");

  for (const request of [
    { method: "GET", mode: "navigate", url: "https://www.sebut.id/kasir" },
    { method: "GET", mode: "cors", url: "https://www.sebut.id/api/v1/transactions" },
    { method: "GET", mode: "cors", url: "https://www.sebut.id/api/v1/access" },
    { method: "POST", mode: "cors", url: "https://www.sebut.id/api/v1/transactions" },
  ]) {
    let responded = false;
    listeners.get("fetch")!({ request, respondWith: () => { responded = true; } });
    assert.equal(responded, false, `must not intercept ${request.mode} ${request.url}`);
  }

  let responded = false;
  listeners.get("fetch")!({
    request: { method: "GET", mode: "no-cors", url: "https://www.sebut.id/_next/static/chunks/app.js" },
    respondWith: (p: Promise<unknown>) => { responded = true; waited = p; },
  });
  assert.equal(responded, true);
  await waited;
  await flush();
  const cached = caches.get("sebut-v7")!;
  assert.ok(cached.has("https://www.sebut.id/_next/static/chunks/app.js"));
  assert.equal(cached.has("/kasir"), false, "pages are never cached");
});
