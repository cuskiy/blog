import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { decodeHTML } from "entities";
import { transform } from "esbuild";

import { searchIndexUrl } from "../src/lib/assets.ts";
import { site } from "../src/lib/config.ts";
import { hashId } from "../src/lib/ids.ts";
import { readSearchEntries } from "../src/lib/search-data.ts";
import { moduleSpecifiers, publishedReference } from "./published-references.ts";

const dist = resolve(process.argv[2] ?? "dist");
const failures: string[] = [];

function fail(where: string, message: string): void {
  failures.push(`${where}: ${message}`);
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      paths.push(...(await walk(path)));
    } else if (entry.isFile()) {
      paths.push(path);
    } else {
      throw new Error(`${path}: expected a regular file or directory`);
    }
  }
  return paths;
}

const voidTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function checkTags(where: string, html: string): void {
  const stack: string[] = [];
  for (const match of html.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [whole, name, attributes] = match;
    if (name === undefined || attributes === undefined) {
      continue;
    }
    if (whole.startsWith("</")) {
      const open = stack.pop();
      if (open !== name) {
        fail(where, `</${name}> closes <${open ?? "nothing"}>`);
        return;
      }
      continue;
    }
    if (!voidTags.has(name) && !attributes.endsWith("/")) {
      stack.push(name);
    }
  }
  if (stack.length > 0) {
    fail(where, `unclosed ${stack.join(", ")}`);
  }
}

function htmlIds(html: string): string[] {
  return Array.from(html.matchAll(/\sid="([^"]+)"/gu), ([, id]) => decodeHTML(id ?? ""));
}

function checkHtml(where: string, html: string): void {
  checkTags(where, html);

  if (/<style\b/i.test(html)) fail(where, "inline <style>");
  if (/\sstyle\s*=/i.test(html)) fail(where, "inline style attribute");
  if (/\son[a-z]+\s*=/i.test(html)) fail(where, "inline event handler");
  if (/<script\b(?![^>]*\bsrc=)/i.test(html)) fail(where, "inline <script>");

  const headings = [...html.matchAll(/<h([1-6])\b/gu)].map((match) => Number(match[1]));
  if (headings.filter((level) => level === 1).length !== 1) {
    fail(where, `expected one h1, found ${headings.filter((level) => level === 1).length}`);
  }
  for (const [index, level] of headings.entries()) {
    const previous = headings[index - 1];
    if (previous !== undefined && level > previous + 1) {
      fail(where, `heading jumps from h${previous} to h${level}`);
    }
  }

  const ids = htmlIds(html);
  const duplicated = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicated.length > 0) fail(where, `duplicate id ${duplicated.join(", ")}`);

  for (const [tag] of html.matchAll(/<img\b[^>]*>/gu)) {
    for (const attribute of ["alt=", "width=", "height="]) {
      if (!tag.includes(attribute)) fail(where, `<img> without ${attribute.slice(0, -1)}`);
    }
  }
  for (const [tag] of html.matchAll(/<a\b[^>]*>/gu)) {
    if (!tag.includes("href=")) fail(where, "<a> without href");
  }
  for (const [tag] of html.matchAll(/<button\b[^>]*>/gu)) {
    if (!tag.includes("type=")) fail(where, "<button> without type");
  }

  if ((html.match(/<main\b/gu) ?? []).length !== 1) {
    fail(where, "expected exactly one <main>");
  }
  for (const [tag] of html.matchAll(/<nav\b[^>]*>/gu)) {
    if (!tag.includes("aria-label=")) fail(where, "<nav> without aria-label");
  }
}

function outputUrl(file: string): URL {
  const path = file.slice(dist.length + 1).replace(/(^|\/)index\.html$/u, "$1");
  return new URL(`/${path}`, site.url);
}

// a page is canonical at the address it is served from; the error page is the exception
function checkCanonical(page: string, html: string): void {
  const found = [...html.matchAll(/<link rel="canonical" href="([^"]*)">/gu)].map((match) => match[1]);
  if (page === join(dist, "404.html")) {
    if (found.length > 0) fail(page, "an error page has no canonical address");
    return;
  }

  const expected = outputUrl(page).href;
  if (found.length !== 1) {
    fail(page, `expected one canonical link, found ${String(found.length)}`);
  } else if (found[0] !== expected) {
    fail(page, `canonical says ${String(found[0])}, the file is served at ${expected}`);
  }
}

async function checkPlayer(): Promise<void> {
  const base = join(dist, "assets/player");
  const paths = await readdir(base);
  const [name] = paths;
  if (paths.length !== 1 || !name) throw new Error("Expected one standalone player release");
  const root = join(base, name);
  const manifest = await readFile(join(root, "SHA256SUMS"), "utf8");
  if (hashId(manifest) !== name) fail(root, "stale player identity");
  const files = [
    "index.js",
    "render.js",
    "sink.js",
    "midi_render.wasm",
    "midi_sink.wasm",
    "index.d.ts",
    "protocol.d.ts",
    "sink.d.ts",
    "notices.txt",
    "source.tar.gz",
  ];
  const entries = manifest.trimEnd().split("\n");
  if (entries.length !== files.length || (await readdir(root)).length !== files.length + 1) {
    fail(root, "Unexpected standalone player inventory");
  }
  const sums = new Set(entries);
  for (const file of files) {
    const data = await readFile(join(root, file));
    const digest = createHash("sha256").update(data).digest("hex");
    if (!data.length || !sums.has(`${digest}  ${file}`)) fail(root, `Missing or invalid companion: ${file}`);
  }
}

async function main(): Promise<void> {
  await checkPlayer();
  const paths = await walk(dist);
  const files = new Set(paths.map((path) => path.slice(dist.length + 1)));
  const html = paths.filter((path) => path.endsWith(".html"));
  const css = paths.find((path) => path.endsWith(".css"));

  if (html.length === 0) fail(dist, "no html produced");

  if (!files.has("robots.txt")) {
    fail(dist, "no robots.txt");
  } else if (/^\s*Disallow:\s*\/\s*$/mu.test(await readFile(join(dist, "robots.txt"), "utf8"))) {
    fail("robots.txt", "still blocks every crawler");
  }

  const pages = new Map<string, { source: string; ids: ReadonlySet<string> }>();
  for (const page of html) {
    const source = await readFile(page, "utf8");
    pages.set(page.slice(dist.length + 1), { source, ids: new Set(htmlIds(source)) });
    checkHtml(page, source);
    checkCanonical(page, source);
  }

  function checkReference(where: string, value: string): void {
    try {
      const target = publishedReference(value, outputUrl(where));
      if (target === undefined) {
        return;
      }
      if (!files.has(target.file)) {
        fail(where, `missing ${value} (${target.file})`);
      } else if (target.fragment !== "" && pages.get(target.file)?.ids.has(target.fragment) === false) {
        fail(where, `missing anchor ${value}`);
      }
    } catch {
      fail(where, `invalid reference ${JSON.stringify(value)}`);
    }
  }

  for (const [file, { source }] of pages) {
    for (const [, value] of source.matchAll(/\s(?:href|src)="([^"]*)"/gu)) {
      checkReference(join(dist, file), decodeHTML(value ?? ""));
    }
  }

  const indexFile = join(dist, searchIndexUrl.slice(1));
  try {
    const entries = readSearchEntries(JSON.parse(await readFile(indexFile, "utf8")));
    for (const entry of entries) {
      checkReference(indexFile, entry.url);
      for (const tag of entry.tags) {
        checkReference(indexFile, tag.url);
      }
    }
  } catch (error) {
    fail(indexFile, String(error));
  }

  const source = css === undefined ? undefined : await readFile(css, "utf8");
  if (css === undefined || source === undefined) {
    fail(dist, "no stylesheet produced");
  } else {
    try {
      await transform(source, { loader: "css" });
    } catch (error) {
      fail(css, `does not parse: ${String(error)}`);
    }
    if (source.includes("!important")) fail(css, "!important");
    // the token block must hang off :root itself: scoping it to a variant strips every colour
    const root = /:root\s*\{([^}]*)\}/u.exec(source);
    if (root === null || !(root[1] ?? "").includes("--page:")) {
      fail(css, "tokens missing from :root");
    }
    if (/-(?:webkit|moz|ms|o)-[a-z]/u.test(source)) fail(css, "vendor prefix");
    if (source.includes("sourceMappingURL")) fail(css, "source map reference");

    // a file name inside url(...) reads as a class name, so it comes out first
    const withoutUrls = source.replace(/url\([^)]*\)/gu, "");
    const declared = new Set(
      [...withoutUrls.matchAll(/\.([a-zA-Z][\w-]*)/gu)].map((match) => match[1]).filter((name) => name !== undefined),
    );
    // markup also lives in the templates, and some of it only appears in certain builds
    const markup = [...html, ...(await walk("src")).filter((path) => path.endsWith(".ts"))];
    const used = new Set<string>();
    for (const file of markup) {
      for (const [, group] of (await readFile(file, "utf8")).matchAll(/class="([^"]+)"/gu)) {
        for (const name of (group ?? "").split(" ")) {
          if (name !== "") used.add(name);
        }
      }
    }
    for (const name of used) {
      if (!declared.has(name) && !name.startsWith("align-") && !name.startsWith("language-")) {
        fail("css", `no rule for .${name}`);
      }
    }
    for (const name of declared) {
      if (!used.has(name)) fail("css", `.${name} is never used`);
    }
  }

  for (const script of paths.filter((path) => path.endsWith(".js"))) {
    const code = await readFile(script, "utf8");
    if (code.length === 0) fail(script, "empty");
    if (/sourceMappingURL|eval\(|new Function\(/u.test(code)) fail(script, "unexpected code");

    for (const [, url] of code.matchAll(/new URL\("([^"]+)", import\.meta\.url\)/gu)) {
      if (url) checkReference(script, url);
    }
    // Check static imports, re-exports and literal dynamic imports in minified bundles.
    for (const target of moduleSpecifiers(script, code)) {
      checkReference(script, target);
    }
  }

  if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
  console.log(`output ok: ${html.length} pages, ${files.size} files`);
}

await main();
