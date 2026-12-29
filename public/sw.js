const PREFIX = "man-plq-flight-tracker-";
const CACHE_NAME = PREFIX + (new URL(self.location.href).searchParams.get("build") || "v2");
const APP_SHELL_ASSETS = [
  "/",
  "/manifest.json",
  "/inter.woff2",
  "/north-sea.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
];

const CACHEABLE_API_PREFIXES = [
  "/api/flights",
  "/api/weather",
  "/api/cph-transfer",
  "/api/inbound",
  "/api/airports",
  "/api/aircraft",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL_ASSETS);
        const shell = await cache.match("/");
        const html = await shell.text();
        const assets = Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g), m => m[1]);
        await cache.addAll([...new Set(assets)]);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(PREFIX) && key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function networkFirstWithCache(request, fallbackUrl) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone()).catch(() => {});
      if (fallbackUrl) {
        await cache.put(fallbackUrl, response.clone()).catch(() => {});
      }
    }
    return response;
  } catch {
    const cached =
      (await cache.match(request)) ||
      (fallbackUrl ? await cache.match(fallbackUrl) : undefined);
    if (cached && fallbackUrl) return cached;
    if (cached) {
      const age = Date.now() - Date.parse(cached.headers.get("date") || "");
      if (age >= 0 && age < 6 * 3600000) {
        const headers = new Headers(cached.headers);
        headers.set("X-Offline-Cache", "1");
        return new Response(cached.body, { headers });
      }
      await cache.delete(request);
    }
    return new Response(
      JSON.stringify({
        error: "You are offline and no saved copy is available yet.",
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Always let Next.js dev/HMR or health checks bypass SW cache
  if (url.pathname === "/api/health" || url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(
      networkFirstWithCache(request, "/").then((response) => {
        if (response.status === 503) {
          return new Response(
            "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>MAN ↔ PLQ Offline</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111318;color:#e2e2e9;font-family:system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:20px;margin:0 0 8px}p{font-size:14px;color:#c4c6d0;margin:0}</style></head><body><main><h1>You’re offline</h1><p>Reconnect briefly to load the app shell; saved flights stay available on this device.</p></main></body></html>",
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            }
          );
        }
        return response;
      })
    );
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    APP_SHELL_ASSETS.includes(url.pathname)
  ) {
    event.respondWith(cacheFirstStatic(request));
    return;
  }

  if (CACHEABLE_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(networkFirstWithCache(request));
  }
});
