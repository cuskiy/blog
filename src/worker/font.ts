import { fontCache } from "../client/cache.ts";
import type { FontMessage } from "../client/cache.ts";
import type { MediaFile } from "../lib/assets.ts";
import { matches, readSoundFont } from "./download.ts";

declare const self: DedicatedWorkerGlobalScope;

function send(message: FontMessage): void {
  self.postMessage(message, message.type === "ready" ? [message.bytes] : []);
}

// Older releases keyed both banks by the entire playlist. Verify their actual
// bytes before adopting them under an independent, content-addressed key.
async function legacy(file: MediaFile): Promise<{ bytes: ArrayBuffer; name: string } | undefined> {
  for (const name of await caches.keys()) {
    if (!/^blog-data-[a-f0-9]{10}$/u.test(name)) continue;
    const hit = await caches.match(file.url, { cacheName: name, ignoreSearch: true });
    if (hit?.status !== 200) continue;
    const bytes = await hit.arrayBuffer();
    if (await matches(bytes, file)) return { bytes, name };
  }
  return undefined;
}

async function download(file: MediaFile): Promise<ArrayBuffer> {
  send({ type: "progress", percent: 0 });
  const response = await fetch(file.url, { cache: "no-store" });
  return readSoundFont(response, file, (percent) => {
    send({ type: "progress", percent });
  });
}

async function load(file: MediaFile): Promise<void> {
  let cache: Cache | undefined;
  let migrated: Awaited<ReturnType<typeof legacy>>;
  try {
    cache = await caches.open(fontCache);
    const hit = await cache.match(file.url);
    if (hit?.status === 200) {
      const saved = await hit.arrayBuffer();
      // A damaged entry must not leave every retry stuck on the same bytes.
      if (await matches(saved, file)) {
        send({ type: "ready", bytes: saved, saved: true });
        return;
      }
      await cache.delete(file.url);
    }
    migrated = await legacy(file);
  } catch (error) {
    // Storage may be disabled; report this without blocking online playback.
    console.error(error);
  }
  const bytes = migrated?.bytes ?? (await download(file));
  send({ type: "preparing" });
  let saved = false;
  if (cache !== undefined) {
    try {
      // Chromium can reject large synthetic ReadableStreams in Cache.put.
      // Snapshot only on a miss, in this short-lived worker, never on the UI thread.
      await cache.put(file.url, new Response(new Blob([bytes])));
      saved = true;
    } catch (error) {
      // Quota exhaustion does not invalidate the verified bytes in memory.
      console.error(error);
    }
  }
  if (saved && cache !== undefined) {
    try {
      // Replace only this bank, and only after committing the verified bytes.
      for (const request of await cache.keys(file.url, { ignoreSearch: true })) {
        if (request.url !== new URL(file.url, self.location.href).href) await cache.delete(request);
      }
      if (migrated !== undefined) {
        const old = await caches.open(migrated.name);
        await old.delete(file.url, { ignoreSearch: true });
      }
    } catch (error) {
      // The verified replacement is already stored. Only cleanup failed.
      console.error(error);
    }
  }
  send({ type: "ready", bytes, saved });
}

self.onmessage = ({ data }: MessageEvent<MediaFile>) => {
  // Recheck storage inside the lock so two tabs never start the same transfer.
  const key = new URL(data.url, self.location.href).pathname;
  const task = "locks" in navigator ? navigator.locks.request(key, async () => load(data)) : load(data);
  void task.catch((error: unknown) => {
    send({ type: "error", message: String(error) });
  });
};
