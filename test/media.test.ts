import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

import { emitMedia } from "../src/build/media.ts";
import { catalog, resolveFont } from "../src/lib/assets.ts";

it("uses the song recommendation only for automatic bank selection", () => {
  assert.equal(resolveFont("auto"), undefined);
  assert.throws(() => resolveFont("auto", "unknown"), /SoundFont/u);
  assert.equal(resolveFont("auto", "salamander"), "salamander");
  assert.equal(resolveFont("musescore", "salamander"), "musescore");
});

it("versions media from the names and bytes actually published", async (test) => {
  const root = await mkdtemp(join(tmpdir(), "blog-media-"));
  test.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "static");
  const track = join(source, "midi", "track.mid");
  const font = join(source, "soundfont", "MuseScore_General.sf3");
  const piano = join(source, "soundfont", "SalamanderGrandPiano.sf3");
  await mkdir(join(source, "midi"), { recursive: true });
  await mkdir(join(source, "soundfont"), { recursive: true });
  await writeFile(track, "MIDI-a");
  await writeFile(font, "font-a");
  await writeFile(piano, "piano-a");
  const attribution = join(source, "soundfont", "MuseScore_General.txt");
  await writeFile(attribution, "credits");
  await writeFile(join(source, "soundfont", "SalamanderGrandPiano.txt"), "piano credits");

  const first = join(root, "first");
  const version = await emitMedia(source, first);
  assert.equal(await readFile(join(first, "assets", "midi", "track.mid"), "utf8"), "MIDI-a");
  const fonts = join(first, "assets", "soundfont");
  assert.equal(await readFile(join(fonts, "MuseScore_General.sf3"), "utf8"), "font-a");
  assert.equal(await readFile(join(fonts, "SalamanderGrandPiano.sf3"), "utf8"), "piano-a");
  const notices = await readFile(join(fonts, "credits.txt"), "utf8");
  assert.match(notices, /MuseScore General\n-+\ncredits/u);
  assert.match(notices, /Salamander Grand Piano\n-+\npiano credits/u);
  assert.deepEqual(await emitMedia(source, join(root, "copy")), version);
  assert.equal(version.fonts.salamander?.size, 7);
  assert.match(version.fonts.musescore?.url ?? "", /MuseScore_General\.sf3\?v=[a-f0-9]{64}$/u);

  await writeFile(track, "MIDI-b");
  const changedTrack = await emitMedia(source, join(root, "changed-track"));
  assert.notDeepEqual(changedTrack.midi, version.midi);
  assert.deepEqual(changedTrack.fonts, version.fonts);
  await writeFile(font, "font-b");
  const changedFont = await emitMedia(source, join(root, "changed-font"));
  assert.notEqual(changedFont.fonts.musescore?.url, changedTrack.fonts.musescore?.url);
  assert.deepEqual(changedFont.fonts.salamander, changedTrack.fonts.salamander);
  assert.deepEqual(changedFont.midi, changedTrack.midi);
  await writeFile(piano, "piano-b");
  const changedPiano = await emitMedia(source, join(root, "changed-piano"));
  assert.notEqual(changedPiano.fonts.salamander?.url, changedFont.fonts.salamander?.url);
  assert.deepEqual(changedPiano.fonts.musescore, changedFont.fonts.musescore);
  await writeFile(attribution, "updated");
  const changedCredits = await emitMedia(source, join(root, "changed-credits"));
  assert.deepEqual(changedCredits.fonts, changedPiano.fonts);
  assert.deepEqual(changedCredits.midi, changedPiano.midi);
  await rename(track, join(source, "midi", "renamed.mid"));
  const renamed = await emitMedia(source, join(root, "renamed"));
  assert.deepEqual(Object.keys(renamed.midi), ["renamed.mid"]);
  const other = { id: "test", label: "Other", file: "other.sf3", attribution: "other.txt" };
  const justOther = { banks: [other], defaultId: other.id };
  const one = join(root, "one");
  await assert.rejects(emitMedia(source, one, justOther), /other\.txt/u);
  const credit = join(source, "soundfont", other.attribution);
  await writeFile(credit, " ");
  await assert.rejects(emitMedia(source, one, justOther), /Empty attribution/u);
  await writeFile(credit, "other credits");
  await assert.rejects(emitMedia(source, one, justOther), /other\.sf3/u);
  await writeFile(join(source, "soundfont", other.file), "other");
  const replacement = await emitMedia(source, one, justOther);
  assert.deepEqual(Object.keys(replacement.fonts), ["test"]);
  assert.deepEqual(replacement.midi, renamed.midi);
  assert.equal(
    await readFile(join(one, "assets", "soundfont", "credits.txt"), "utf8"),
    "SoundFonts for the music room\n==============================\n\nOther\n-----\nother credits\n",
  );
  const extra = await emitMedia(source, join(root, "extra"), { ...catalog, banks: [...catalog.banks, other] });
  assert.deepEqual(extra.fonts, { ...renamed.fonts, ...replacement.fonts });
  for (const bad of [
    { id: "../test" },
    { id: "auto" },
    { file: "../something.sf3" },
    { attribution: "../../private.txt" },
    { label: "" },
  ]) {
    await assert.rejects(emitMedia(source, one, { ...justOther, banks: [{ ...other, ...bad }] }), /Invalid/u);
  }
  await assert.rejects(emitMedia(source, one, { ...justOther, banks: [other, other] }), /duplicate/u);
  await assert.rejects(emitMedia(source, one, { ...justOther, defaultId: "removed" }), /Unknown default/u);
  await assert.rejects(emitMedia(source, one, { ...justOther, defaultId: "auto" }), /Unknown default/u);
  await rm(piano);
  await assert.rejects(emitMedia(source, join(root, "missing")), /SalamanderGrandPiano/);
});
