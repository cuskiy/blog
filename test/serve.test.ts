import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

import { createPreviewServer } from "../src/serve.ts";

it("does not start without a published error page", async (test) => {
  const fixture = await mkdtemp(join(tmpdir(), "blog-preview-"));
  test.after(() => rm(fixture, { recursive: true, force: true }));
  await assert.rejects(createPreviewServer(fixture), /404\.html: missing published error page/u);
});

it("serves only published files, responds to HEAD, and preserves directory URL encoding", async (test) => {
  const fixture = await mkdtemp(join(tmpdir(), "blog-preview-"));
  test.after(() => rm(fixture, { recursive: true, force: true }));
  const dist = join(fixture, "dist");
  await mkdir(join(dist, "你好"), { recursive: true });
  await writeFile(join(dist, "404.html"), "Not found");
  await writeFile(join(dist, "player.wasm"), Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  await writeFile(join(dist, "你好", "index.html"), "你好");
  await writeFile(join(fixture, "external.txt"), "Outside the published directory");
  await symlink(join(fixture, "external.txt"), join(dist, "external.txt"));

  const server = await createPreviewServer(dist);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  test.after(async () => {
    server.close();
    await once(server, "close");
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${String(address.port)}`;
  const wasm = await fetch(`${origin}/player.wasm`);
  assert.equal(wasm.headers.get("content-type"), "application/wasm");
  assert.equal((await wasm.arrayBuffer()).byteLength, 8);
  const slug = encodeURIComponent("你好");

  const redirect = await fetch(`${origin}/${slug}?q=1`, { redirect: "manual" });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), `/${slug}/?q=1`);
  const page = await fetch(`${origin}/${slug}/`);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "你好");
  const head = await fetch(`${origin}/${slug}/`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(Buffer.byteLength("你好")));
  assert.equal(await head.text(), "");
  const post = await fetch(`${origin}/${slug}/`, { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  assert.equal((await fetch(`${origin}/bad%`, { redirect: "manual" })).status, 400);
  assert.equal((await fetch(`${origin}/missing`, { redirect: "manual" })).status, 404);
  const external = await fetch(`${origin}/external.txt`);
  assert.equal(external.status, 404);
  assert.equal(await external.text(), "Not found");
});
