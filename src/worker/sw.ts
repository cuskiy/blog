import { midiBaseUrl } from "../lib/assets.ts";
import { routes } from "../lib/config.ts";

declare const self: ServiceWorkerGlobalScope;
declare const __ASSET_VERSION__: string;
declare const __MUSIC_VERSION__: string;
declare const __OFFLINE_FILES__: Record<string, string>;

const assetCachePrefix = "blog-assets-";
const assetCache = `${assetCachePrefix}${__ASSET_VERSION__}`;
const musicPrefix = "blog-music-";
const musicCache = musicPrefix + __MUSIC_VERSION__;
const contentAddressed = /^\/assets\/(?:(?:js|player)\/|[0-9a-f]{10}\.)/u;
const musicFiles = __OFFLINE_FILES__;

async function installMusic(): Promise<void> {
  const cache = await caches.open(musicCache);
  try {
    await prepare(cache);
  } catch (error) {
    // addAll commits the HTML atomically. Never delete a complete release if
    // only the worker code changed and this install reused its cache name.
    if ((await cache.match(routes.music)) === undefined) await caches.delete(musicCache);
    throw error;
  }
  await self.skipWaiting();
}

async function verified(response: Response, integrity: string): Promise<boolean> {
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return integrity === "sha256-" + new Uint8Array(digest).toBase64();
}

async function prepare(cache: Cache): Promise<void> {
  const requests: Request[] = [];
  // Only reuse URLs that identify immutable bytes. All new responses have to
  // match the staged release, including HTML served during a partial deploy.
  const previous = (await caches.keys()).filter((name) => name.startsWith(musicPrefix) && name !== musicCache).at(-1);
  for (const [url, integrity] of Object.entries(musicFiles)) {
    if (previous !== undefined && (contentAddressed.test(url) || url.startsWith(midiBaseUrl))) {
      const hit = await caches.match(url, { cacheName: previous });
      if (hit?.status === 200 && (await verified(hit.clone(), integrity))) {
        await cache.put(url, hit);
        continue;
      }
    }
    requests.push(new Request(url, { cache: "reload", integrity }));
  }
  await cache.addAll(requests);
}

self.addEventListener("install", (event) => {
  event.waitUntil(installMusic());
});

function musicPath(path: string): boolean {
  return path === routes.music || path === routes.music.slice(0, -1);
}

// Keep immutable resources from *every* older release while another music
// document can still request them. Never sweep a newer installation in flight.
async function retire(): Promise<void> {
  const versions = (await caches.keys()).filter((key) => key.startsWith(musicPrefix));
  const current = versions.indexOf(musicCache);
  if (current <= 0) return;
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (clients.some((client) => musicPath(new URL(client.url).pathname))) return;
  await Promise.all(versions.slice(0, current).map(async (name) => caches.delete(name)));
}

async function activate(): Promise<void> {
  for (const key of await caches.keys()) {
    if (key.startsWith(assetCachePrefix) && key !== assetCache) await caches.delete(key);
  }
  await self.clients.claim();
  await retire();
}

self.addEventListener("activate", (event) => {
  event.waitUntil(activate());
});

async function musicPage(request: Request): Promise<Response> {
  // A network-first navigation can combine new HTML with a partial release.
  // The browser checks sw.js on navigation; a successful install switches
  // the next navigation, not this document.
  const saved = await lookup(new Request(new URL(routes.music, self.location.origin)), musicCache);
  return saved ?? fetch(request, { cache: "no-cache" });
}

async function lookup(request: Request, cacheName?: string): Promise<Response | undefined> {
  try {
    return await caches.match(request, cacheName === undefined ? {} : { cacheName });
  } catch (error) {
    // Storage may have become unavailable since installation. Try the network.
    console.error(error);
    return undefined;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || request.headers.has("range")) {
    return;
  }
  if (request.mode === "navigate" && musicPath(url.pathname)) {
    event.waitUntil(retire());
    event.respondWith(musicPage(request));
    return;
  }

  const path = url.pathname + url.search;
  if (Object.hasOwn(musicFiles, path)) {
    event.respondWith(lookup(request, musicCache).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (!contentAddressed.test(url.pathname) && !url.pathname.startsWith(midiBaseUrl)) return;

  event.respondWith(
    (async () => {
      const hit = await lookup(request);
      if (hit?.status === 200) return hit;
      const response = await fetch(request);
      if (response.status === 200 && contentAddressed.test(url.pathname)) {
        const copy = response.clone();
        event.waitUntil(
          caches
            .open(assetCache)
            .then(async (cache) => {
              await cache.put(request, copy);
            })
            .catch((error: unknown) => {
              // An optional asset cache must not prevent an online response.
              console.error(error);
            }),
        );
      }
      return response;
    })(),
  );
});
