# Blog

Use Nix with flakes enabled on x86-64 Linux, ARM64 Linux or Apple Silicon
macOS. The pinned nixpkgs no longer supports Intel macOS.
Local builds and GitHub Pages use the same
`flake.lock`, `package-lock.json`, `player/Cargo.lock` and Rust toolchain.
No system Rust installation, global npm tools or preparatory shell scripts.
The first run needs network access for pinned tools and dependencies. In a
Git checkout Nix sees tracked files only: include new files under `nix/`
and any new content in the source before using these commands.

## Build and preview

- `nix run` starts a local preview at <http://localhost:3000/>.
  Use `nix run -- 4000` for another port. `nix run .#preview` is the same app.
- `nix build` installs the static site in `result/`. The explicit target is
  `nix build .#site`. Use `-o NAME` to keep several outputs.
- `nix build .#player` packages the standalone modules, WASM binaries,
  declarations, notices, corresponding sources and hashes.
- `nix build .#example` builds the [media-free demo](player/README.md#standalone-example).

The default commands check syntax, compile and package. They do not run
formatters, lint, a separate type check, tests or output audits. TypeScript
uses `--noCheck` for parsing and declaration emission. Rust still type-checks
when compiling to WASM. Missing inputs and generation errors are fatal.

## Development and CI

- `nix build .#code` runs strict TypeScript, ESLint, Stylelint, Prettier,
  nixfmt, rustfmt, Clippy and native and SIMD WASM checks.
- `nix build .#tests` includes the code checks and both Node and Rust tests.
- `nix flake check --no-update-lock-file` runs the CI gate, including the
  installed site and demo, preview wrapper, release checksums and byte-for-byte
  WASM relinking from the shipped source archive.
- `nix fmt` formats Nix files. `nix develop` provides Node, nixfmt and the
  pinned Rust toolchain. For web-only checks, use `npm ci` and
  `npm run code:web` in that shell. The optional third-bank fixture requires
  a separately supplied `TEST_SF3`; CI uses the two distributed banks.

A standalone page at `content/pages/<slug>.dj` is published directly at
`/<slug>/`. The build fails if that address would overwrite a built-in page.

`src/build.ts` owns staging and publication. `src/build/assets.ts` bundles the
assets; `src/build/render.ts` emits pages and indexes from the same content and
pagination. The generator stages `dist/` inside the derivation, not in the
checkout. The install phase copies the tree without deleting anything from
its source. `nix/dev.nix` audits the installed files separately and
compares the bundled player to the standalone package. Pages uploads that
same output after the checks pass. Preview serves it without consulting
the checkout's `dist/`.

## Music room

The music room uses the [standalone player](player/README.md). Its pure Rust
SoundFont sampler, MIDI scheduler and linked peak protection compile to
the same WebAssembly module used by the demo. The first track or manual
bank click activates audio before download. No SF3 is requested on page
open. A worker renders the entire selection, including its release, before
playback. Switching songs cancels unfinished work. Only the current song's
stereo audio is kept, up to 256 MiB (about 11:39 at 48 kHz). Longer
performances report an error rather than starting a partial song.

For an opt-in device-free comparison, run `node scripts/sampler/offline.ts
RELEASE_DIR SCALAR_DIR` with the two renderer builds. The script creates a short
score, enumerates the catalog, and limits each child to ten seconds. It is
not part of the build, preview or player.

Automatic is the default. It uses each file's explicit `soundFont` in
`src/lib/content/music.ts`. A manual choice applies across the playlist.
MuseScore General preserves multi-instrument parts and drums. Salamander
Grand Piano uses a sampled Yamaha C5 for every part, including percussion.
The playlist recommends Salamander for acoustic piano alone and MuseScore
for other instrumentation. Edit the ID to change an arrangement's choice;
the player does not infer a bank from a title or the score.

The last successfully prepared choice is remembered, including Automatic.
Switching to the same bank keeps the current performance. A different bank
stops the old renderer before lookup, retains the output device and shows
progress in the selected button. A playing song restarts; a paused song
stays paused at the start. Failures leave the choice available for retry.
There is no cross-bank fallback.

Select a bank card directly. The check mark shows the selected policy.
In Automatic, the player also names the bank used for the song. Play starts
the first song if none is selected. Previous and next follow playlist order
without wrapping. The playlist buttons use the same play/pause state.

Set each literal `title` and optional `artist` independently. Drag the timeline
to preview a time; releasing seeks. Darker ink marks playback in light mode,
lighter ink in dark mode. The intermediate tone shows rendered progress.
After rendering, Web Audio schedules the complete performance. Seeking,
resuming and replaying use the same audio. Paused seeks stay paused.

Open playback settings for mode and volume. Volume starts at 100% (9×
before linked peak protection). At 50% the protected mix plays at half
amplitude; 0% mutes without pausing. The default mode stops
at the end of a song. Repeat restarts it; sequential playback ends
at the last song without wrapping. Only natural completion advances.
Mode and volume are local to this page. See
`/assets/soundfont/credits.txt` for sample sources, conversion and licenses.
The service worker is built separately and published at `/sw.js`.
Each MIDI and SoundFont URL has its own content digest. The service worker
installs the music page, its player and the entire MIDI playlist as a release.
A dedicated download worker checks and stores only requested SoundFonts,
independently of player releases. Offline playback needs a successful install
and a complete cached bank. Interrupted downloads restart; clearing site data
or browser eviction removes offline access. For a non-destructive update, go
online, allow the new worker to install, then reopen the music room. Compare
the player directory in the source link with the intended release and the
module and WASM URLs in Network. Do not clear the SoundFont cache.

**Changing the catalog.** Edit `catalog` in `src/lib/assets.ts` and the
corresponding files under `static/soundfont/`. Give each entry a stable unique
lowercase ID (letters, digits and hyphens; start with a letter), a unique local
`.sf3` filename, a label, optional short label and note and a local `.txt` attribution file
with the required notices. Both names start with a letter or digit and use
ASCII letters, digits, underscores, dots or hyphens; no directories. Set
`defaultId` to a bank ID or, with multiple banks, the reserved choice `auto`.
Update any playlist references to removed IDs. A missing or unknown recommendation is an error.
Rebuild. A single bank works too, without a redundant automatic choice. Order, labels,
the combined credits and versioned downloads follow the catalog. Removed
preferences revert to the default. Neither the MIDI files nor the
[standalone player](player/README.md) contain the site's choices.

## Before publishing

When refactoring, build the current checkout and compare the published output
before and after. Keep intentional behavior fixes separate from output-equivalent
changes, and run `nix flake check --no-update-lock-file` before publishing.
