import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { build as esbuild } from "esbuild";

import type { Assets } from "../lib/assets.ts";
import { hashId } from "../lib/ids.ts";
import { friends } from "../lib/links.ts";
import { emitMedia } from "./media.ts";

export async function bundle(root: string, staging: string): Promise<Assets> {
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

  async function emitScript(name: string, options: ScriptOptions): Promise<string> {
    const { entry, files } = await compileScript(`client/${name}`, options);
    for (const file of files) {
      await writeBundleFile(`assets/js/${file.name}`, file.contents);
    }
    return `/assets/js/${entry.name}`;
  }

  // the worklet is fetched by URL from inside the player, so it carries its own hash: a cached
  // copy can never end up paired with a newer library
  async function emitProcessor(): Promise<string> {
    const source = await readFile(
      join(root, "node_modules", "spessasynth_lib", "dist", "spessasynth_processor.min.js"),
    );
    return writeAsset("assets/processor", ".js", source);
  }

  const mediaDefine = { __MEDIA_VERSION__: JSON.stringify(await emitMedia(join(root, "static"), staging)) };

  async function emitWorker(version: string): Promise<void> {
    const { files } = await compileScript("worker/sw", {
      format: "iife",
      define: { ...mediaDefine, __ASSET_VERSION__: JSON.stringify(version) },
    });
    const [worker] = files;
    if (worker === undefined || files.length !== 1) {
      throw new Error("the service worker must compile to exactly one file");
    }
    // registered by URL, so this one file keeps a stable name
    await writeBundleFile("sw.js", worker.contents);
  }
  const processor = await emitProcessor();
  const define = { ...mediaDefine, __PROCESSOR_URL__: JSON.stringify(processor) };

  const scripts: Assets["scripts"] = {
    music: await emitScript("music", { format: "esm", define }),
    search: await emitScript("search", { format: "esm" }),
    oneko: await emitScript("oneko", { format: "iife" }),
    about: await emitScript("about", { format: "esm" }),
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

  // the worker stamps its asset cache with this, so a deploy retires the previous one
  await emitWorker(hashId([css, ...Object.values(scripts), ...Object.values(avatars)].join(" ")));

  await cp(join(root, "static", "robots.txt"), join(staging, "robots.txt"));

  // the site's own avatar is a blogroll address, so it is published as it stands
  const siteAvatar = "/assets/cuskiy.avif";
  await cp(join(root, "static", "cuskiy.avif"), join(staging, siteAvatar.slice(1)));

  return { css, scripts, favicon, icons, art, siteAvatar, avatars };
}
