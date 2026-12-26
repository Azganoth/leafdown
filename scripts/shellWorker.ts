/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope;
declare const paths: string[];
declare const version: string;

const prefix = "leafdown-shell-";
const current = prefix + version;
const urls = new Set(paths.map((path) => new URL(path, self.location.origin).href));

self.addEventListener("install", (event) => {
  const requests = paths.map(
    (path) => new Request(path, { cache: "reload", credentials: "omit", redirect: "error" }),
  );
  event.waitUntil(caches.open(current).then((cache) => cache.addAll(requests)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== current)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !urls.has(request.url)) return;
  event.respondWith(
    caches
      .match(request, { cacheName: current, ignoreVary: true })
      .then((cached) => cached ?? fetch(request)),
  );
});
