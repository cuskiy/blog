import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { build as esbuild } from "esbuild";

import type { Assets } from "../lib/assets.ts";
import { soundFontCredits } from "../lib/assets.ts";
import { routes, site } from "../lib/config.ts";
import { hashId, indexFile } from "../lib/ids.ts";
import { friends } from "../lib/links.ts";
import { emitMedia } from "./media.ts";

export async function bundle(root: string, staging: string) {
  async function writeBundleFile(path: string, contents: Uint8Array): Promise<void> {
    const target = join(staging, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }

  async function writeAsset(dir: string, extension: string, contents: Uint8Array): Promise<string> {
    const path = `${dir}/${hashId(contents)}${extension}`;
    await writeBundleFile(path, contents);
    return `/${path}`;
  }

  // a file that is copied as it stands: same rule, the id comes from the bytes
  async function copyAsset(source: string): Promise<string> {
    return writeAsset("assets", extname(source), await readFile(join(root, "src/assets", source)));
  }

  async function compileStyle(): Promise<Uint8Array> {
    const output = await esbuild({
      entryPoints: [join(root, "src/assets/style.css")],
      bundle: false,
      minify: true,
      target: "esnext",
      write: false,
      logLevel: "silent",
    });
    const [file] = output.outputFiles;
    if (file === undefined) {
      throw new Error("esbuild produced no stylesheet");
    }
    return file.contents;
  }

  interface ScriptOptions {
    readonly format: "esm" | "iife";
    readonly define?: Readonly<Record<string, string>>;
  }

  // Splitting keeps the heavy music player off the critical path: the entry stays tiny and the
  // chunks arrive when they are imported, each under its own content hash.
  interface CompiledScript {
    readonly entry: { readonly name: string; readonly contents: Uint8Array };
    readonly files: readonly { readonly name: string; readonly contents: Uint8Array }[];
  }

  // The bundle names itself after its contents, and points at its chunks by name, so the
  // names have to be esbuild's own: ours would break the imports it writes.
  async function compileScript(name: string, { format, define }: ScriptOptions): Promise<CompiledScript> {
    const output = await esbuild({
      entryPoints: [join(root, "src", `${name}.ts`)],
      bundle: true,
      splitting: format === "esm",
      plugins: [
        {
          name: "standalone-player",
          setup(build) {
            build.onResolve({ filter: /\/player\/web\/index\.ts$/ }, () => ({
              path: `${player}/index.js`,
              external: true,
            }));
          },
        },
      ],
      format,
      minify: true,
      target: "esnext",
      write: false,
      logLevel: "silent",
      outdir: "assets/js",
      entryNames: "[hash]",
      chunkNames: "[hash]",
      metafile: true,
      ...(define === undefined ? {} : { define }),
    });

    const files = output.outputFiles.map((file) => ({ name: basename(file.path), contents: file.contents }));
    const entryName = Object.entries(output.metafile.outputs).find(
      ([, summary]) => summary.entryPoint !== undefined,
    )?.[0];
    const entry = files.find((file) => file.name === basename(entryName ?? ""));
    if (entry === undefined) {
      throw new Error(`esbuild produced no entry for ${name}`);
    }
    return { entry, files };
  }

  // Use exactly the same relocatable ES module and companions as a standalone host.
  const directory = process.env.PLAYER_RELEASE;
  if (!directory) throw new Error("Missing PLAYER_RELEASE: build the site with nix build .#site");
  const player = `/assets/player/${hashId(await readFile(join(directory, "SHA256SUMS")))}`;
  // Own the staging directory: recursively copying a Nix output would make it read-only.
  const musicFiles: string[] = [];
  for (const name of (await readdir(directory)).toSorted()) {
    const path = `${player}/${name}`;
    await writeBundleFile(path, await readFile(join(directory, name)));
    musicFiles.push(path);
  }
  async function emitScript(name: string, options: ScriptOptions, offline = false): Promise<string> {
    const { entry, files } = await compileScript(name, options);
    for (const file of files) {
      const path = `assets/js/${file.name}`;
      await writeBundleFile(path, file.contents);
      if (offline) musicFiles.push(`/${path}`);
    }
    return `/assets/js/${entry.name}`;
  }

  const source = join(root, "static");
  const media = await emitMedia(source, staging);
  const download = await emitScript("worker/font", { format: "iife" }, true);
  const define = {
    __FONT_WORKER_URL__: JSON.stringify(download),
    __FONT_FILES__: JSON.stringify(media.fonts),
    __MIDI_URLS__: JSON.stringify(media.midi),
  };

  const scripts: Assets["scripts"] = {
    music: await emitScript("client/music", { format: "esm", define }, true),
    search: await emitScript("client/search", { format: "esm" }),
    oneko: await emitScript("client/oneko", { format: "iife" }),
    about: await emitScript("client/about", { format: "esm" }),
  };

  const css = await writeAsset("assets", ".css", await compileStyle());
  const favicon = await copyAsset("favicon.ico");
  const icons = [
    { src: await copyAsset("icon-192.png"), sizes: "192x192", type: "image/png" },
    { src: await copyAsset("icon-512.png"), sizes: "512x512", type: "image/png" },
  ];
  const art = await copyAsset("music/lineart.webp");

  const avatars: Record<string, string> = {};
  for (const file of await readdir(join(root, "src/assets", "avatar"))) {
    avatars[file] = await copyAsset(join("avatar", file));
  }
  for (const friend of friends) {
    if (avatars[friend.avatar] === undefined) {
      throw new Error(`${friend.avatar}: listed in links.ts but missing from src/assets/avatar`);
    }
  }

  await cp(join(source, "robots.txt"), join(staging, "robots.txt"));

  // the site's own avatar is a blogroll address, so it is published as it stands
  const siteAvatar = "/assets/cuskiy.svg";
  await cp(join(source, "cuskiy.svg"), join(staging, siteAvatar.slice(1)));

  const assets: Assets = { css, scripts, favicon, icons, art, player, siteAvatar, avatars };

  // Include the final HTML, not just the JS: changing the playlist changes the offline page.
  async function emitWorker(): Promise<void> {
    const files = [
      routes.music,
      "/manifest.webmanifest",
      siteAvatar,
      soundFontCredits,
      ...musicFiles,
      css,
      art,
      favicon,
      ...icons.map((icon) => icon.src),
      ...Object.values(media.midi),
    ];
    const integrity: Record<string, string> = {};
    for (const url of files) {
      const path = url === routes.music ? indexFile(url) : new URL(url, site.url).pathname;
      const bytes = await readFile(join(staging, path));
      integrity[url] = `sha256-${createHash("sha256").update(bytes).digest("base64")}`;
    }
    const { files: outputs } = await compileScript("worker/sw", {
      format: "iife",
      define: {
        __MUSIC_VERSION__: JSON.stringify(hashId(JSON.stringify(integrity))),
        __OFFLINE_FILES__: JSON.stringify(integrity),
        __ASSET_VERSION__: JSON.stringify(
          hashId([css, ...Object.values(scripts), ...Object.values(avatars)].join(" ")),
        ),
      },
    });
    const [worker] = outputs;
    if (worker === undefined || outputs.length !== 1) {
      throw new Error("the service worker must compile to exactly one file");
    }
    await writeBundleFile("sw.js", worker.contents);
  }

  return { assets, emitWorker };
}
