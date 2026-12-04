import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { midiBaseUrl, soundFontUrl } from "../lib/assets.ts";

const staticPath = (url: string): string => url.slice("/assets/".length);

export async function emitMedia(source: string, output: string): Promise<string> {
  const tracks = (await readdir(join(source, staticPath(midiBaseUrl))))
    .filter((name) => name.endsWith(".mid"))
    .toSorted();
  const urls = [soundFontUrl, ...tracks.map((name) => `${midiBaseUrl}${name}`)];
  const hash = createHash("sha256");

  for (const url of urls) {
    const bytes = await readFile(join(source, staticPath(url)));
    const target = join(output, url.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx" });
    // Frame each file so the fingerprint depends on its name, boundaries, and published bytes.
    hash.update(JSON.stringify([url, bytes.length]));
    hash.update(bytes);
  }
  return hash.digest("hex").slice(0, 10);
}
