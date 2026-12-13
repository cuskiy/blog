import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { catalog, midiBaseUrl, soundFontCredits } from "../lib/assets.ts";
import type { Catalog, MediaFile } from "../lib/assets.ts";

const staticPath = (url: string): string => url.slice("/assets/".length);

export function validateCatalog(selection: Catalog): void {
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const { id, file, label, attribution } of selection.banks) {
    if (id === "auto" || !/^[a-z][a-z0-9-]*$/u.test(id) || ids.has(id) || !label.trim())
      throw new Error(`Invalid or duplicate SoundFont: ${id}`);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.sf3$/u.test(file) || names.has(file))
      throw new Error(`Invalid or duplicate SoundFont filename: ${file}`);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.txt$/u.test(attribution)) throw new Error(`Invalid attribution for ${id}`);
    ids.add(id);
    names.add(file);
  }
  if (ids.size > 1) ids.add("auto");
  if (!ids.has(selection.defaultId)) throw new Error(`Unknown default SoundFont: ${selection.defaultId}`);
}

export async function emitMedia(source: string, output: string, selection: Catalog = catalog) {
  validateCatalog(selection);
  async function publish(path: string): Promise<MediaFile> {
    const bytes = await readFile(join(source, staticPath(path)));
    const target = join(output, path.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: "wx" });
    const hash = createHash("sha256").update(bytes).digest("hex");
    return { url: `${path}?v=${hash}`, size: bytes.length, hash };
  }

  const fonts: Record<string, MediaFile> = {};
  const credits = ["SoundFonts for the music room\n=============================="];
  for (const bank of selection.banks) {
    const text = (await readFile(join(source, "soundfont", bank.attribution), "utf8")).trim();
    if (!text) throw new Error(`Empty attribution for ${bank.id}`);
    credits.push(`${bank.label}\n${"-".repeat(bank.label.length)}\n${text}`);
    const media = await publish(`/assets/soundfont/${bank.file}`);
    if (!media.size) throw new Error(`Empty SoundFont: ${bank.file}`);
    fonts[bank.id] = media;
  }
  await writeFile(join(output, soundFontCredits.slice(1)), credits.join("\n\n") + "\n", { flag: "wx" });
  const midi: Record<string, string> = {};
  for (const name of (await readdir(join(source, staticPath(midiBaseUrl)))).toSorted()) {
    if (name.endsWith(".mid")) midi[name] = (await publish(midiBaseUrl + name)).url;
  }
  return { fonts, midi };
}
