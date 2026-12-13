import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { minify as minifyHtml } from "html-minifier-terser";

import { bundle } from "./build/assets.ts";
import { render } from "./build/render.ts";
import { site } from "./lib/config.ts";
import { hasErrorCode } from "./lib/fs.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const staging = join(root, "dist.tmp");
const previous = `${dist}.old`;
const lock = join(root, "dist.lock");

async function emit(path: string, content: string): Promise<void> {
  // a leading slash belongs to the address, not to the path inside dist
  const target = join(staging, path.replace(/^\//u, ""));
  await mkdir(dirname(target), { recursive: true });
  const body = path.endsWith(".html")
    ? await minifyHtml(content, { collapseWhitespace: true, removeComments: true })
    : content;
  // Routes from content must not overwrite a fixed page or another emitted file.
  await writeFile(target, body, { encoding: "utf8", flag: "wx" });
}

async function renameIfPresent(from: string, to: string): Promise<boolean> {
  try {
    await rename(from, to);
    return true;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) {
      return false;
    }
    throw error;
  }
}

async function restorePrevious(): Promise<void> {
  try {
    await lstat(dist);
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) {
      throw error;
    }
    // A killed build may have moved the previous output aside before publishing.
    await renameIfPresent(previous, dist);
  }
}

async function publish(): Promise<void> {
  await rm(previous, { recursive: true, force: true });
  const moved = await renameIfPresent(dist, previous);
  try {
    await rename(staging, dist);
  } catch (error) {
    if (moved) {
      try {
        await rename(previous, dist);
      } catch (rollback) {
        throw new AggregateError(
          [error, rollback],
          `could not publish or restore ${dist}; previous output is at ${previous}`,
          { cause: rollback },
        );
      }
    }
    throw error;
  }
  await rm(previous, { recursive: true, force: true });
}

export async function build(): Promise<number> {
  // The feed and the links page append absolute paths to this origin.
  const url = new URL(site.url);
  if (url.origin !== site.url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new Error(`site.url must be a bare origin, got ${JSON.stringify(site.url)}`);
  }

  // two builds sharing one staging directory would interleave and leave a mixed dist behind
  try {
    await writeFile(lock, "", { flag: "wx" });
  } catch (error) {
    if (hasErrorCode(error, "EEXIST")) {
      throw new Error(`another build is running, or ${basename(lock)} was left behind by a crashed one`, {
        cause: error,
      });
    }
    throw error;
  }

  try {
    await restorePrevious();
    await rm(staging, { recursive: true, force: true });
    const { assets, emitWorker } = await bundle(root, staging);
    const count = await render(root, assets, emit);
    await emitWorker();

    await publish();
    return count;
  } finally {
    try {
      await rm(staging, { recursive: true, force: true });
    } finally {
      await rm(lock, { force: true });
    }
  }
}
