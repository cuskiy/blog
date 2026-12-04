import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

import { emitMedia } from "../src/build/media.ts";

it("versions media from the names and bytes actually published", async (test) => {
  const root = await mkdtemp(join(tmpdir(), "blog-media-"));
  test.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "static");
  const track = join(source, "midi", "track.mid");
  const font = join(source, "soundfont", "GeneralUserGS.sf3");
  await mkdir(join(source, "midi"), { recursive: true });
  await mkdir(join(source, "soundfont"), { recursive: true });
  await writeFile(track, "MIDI-a");
  await writeFile(font, "font-a");

  const first = join(root, "first");
  const version = await emitMedia(source, first);
  assert.equal(await readFile(join(first, "assets", "midi", "track.mid"), "utf8"), "MIDI-a");
  assert.equal(await readFile(join(first, "assets", "soundfont", "GeneralUserGS.sf3"), "utf8"), "font-a");
  assert.equal(await emitMedia(source, join(root, "copy")), version);

  await writeFile(track, "MIDI-b");
  const changedTrack = await emitMedia(source, join(root, "changed-track"));
  assert.notEqual(changedTrack, version);
  await writeFile(font, "font-b");
  const changedFont = await emitMedia(source, join(root, "changed-font"));
  assert.notEqual(changedFont, changedTrack);
  await rename(track, join(source, "midi", "renamed.mid"));
  assert.notEqual(await emitMedia(source, join(root, "renamed")), changedFont);
});
