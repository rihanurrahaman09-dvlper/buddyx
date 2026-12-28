const CACHE_NAME = "buddyx-shell-v4";
const PRECACHE_URLS = [
  "/",
  "/buddyx-logo.png",
  "/buddyx-icon-192.png",
  "/favicon.ico",
  "/manifest.json",
];

function isDevOrDynamicPath(url) {
  const p = url.pathname;
  return (
    p.startsWith("/_serverFn") ||
    p.startsWith("/api/") ||
    p.startsWith("/__/auth/") ||
    p === "/auth" ||
    p.startsWith("/auth/") ||
    p.startsWith("/node_modules/") ||
    p.startsWith("/@vite/") ||
    p.startsWith("/@fs/") ||
    p.startsWith("/@id/") ||
    p.startsWith("/src/") ||
    p.startsWith("/__vite") ||
    url.searchParams.has("v") ||
    url.searchParams.has("t")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {})),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isDevOrDynamicPath(url)) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(req, clone).catch(() => {}));
          return res;
        })
        .catch(
          async () => (await caches.match(req)) || (await caches.match("/")) || Response.error(),
        ),
    );
    return;
  }

  if (/\.(?:js|css|svg|ico|png|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              void caches.open(CACHE_NAME).then((cache) => cache.put(req, clone).catch(() => {}));
            }
            return res;
          }),
      ),
    );
  }
});
