import { dataCache, dataCachePrefix, mediaQuery } from "../client/cache.ts";
import { midiBaseUrl } from "../lib/assets.ts";

// The common worker library declares self as WorkerGlobalScope. This entry is only
// registered as a service worker, where self is the narrower ServiceWorkerGlobalScope.
declare const self: ServiceWorkerGlobalScope;
const worker = self;

declare const __ASSET_VERSION__: string;

const assetCachePrefix = "blog-assets-";
const assetCache = `${assetCachePrefix}${__ASSET_VERSION__}`;
const contentAddressed = /^\/assets\/(?:js|processor)\/|^\/assets\/[0-9a-f]{10}\./u;

function cacheFor(url: URL): string | undefined {
  // Only cache current MIDI requests. The player owns soundfont caching.
  if (url.pathname.startsWith(midiBaseUrl)) {
    return url.search === mediaQuery ? dataCache : undefined;
  }
  return contentAddressed.test(url.pathname) ? assetCache : undefined;
}

worker.addEventListener("install", (event) => {
  event.waitUntil(worker.skipWaiting());
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then(async (keys) => {
        const obsolete = keys.filter(
          (key) =>
            (key.startsWith(assetCachePrefix) && key !== assetCache) ||
            (key.startsWith(dataCachePrefix) && key !== dataCache),
        );
        await Promise.all(obsolete.map((key) => caches.delete(key)));
      })
      .catch((error: unknown) => {
        // Cache maintenance is optional; the worker can still serve network responses.
        console.error(error);
      })
      .then(() => worker.clients.claim()),
  );
});

worker.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || request.headers.has("range")) {
    return;
  }
  const cacheName = cacheFor(url);
  if (cacheName === undefined) {
    return;
  }

  event.respondWith(
    (async () => {
      let cache: Cache | undefined;
      try {
        cache = await caches.open(cacheName);
        const hit = await cache.match(request);
        if (hit?.status === 200) {
          return hit;
        }
      } catch {
        // A cache read failure must not make a reachable asset unavailable.
      }

      const response = await fetch(request);
      if (response.status === 200 && cache !== undefined) {
        event.waitUntil(
          cache.put(request, response.clone()).catch(() => {
            // A failed cache write cannot affect the successful network response.
          }),
        );
      }
      return response;
    })(),
  );
});
