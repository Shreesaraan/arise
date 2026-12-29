const CACHE_NAME = "arise-shell-v3";
const ICON_ASSETS = [
  "/manifest.webmanifest",
  "/pwa-192-v3.png",
  "/pwa-512-v3.png",
  "/pwa-maskable-192-v3.png",
  "/pwa-maskable-512-v3.png",
  "/pwa-apple-180-v3.png",
  "/favicon.ico",
  "/logo.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ICON_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
