# Blog integration and redistribution

2026-12-12, local candidate, Firefox 161.0.1 mock cubeb, temporary
profile. Built the public player once per site build. The host script imports
its ES entry by versioned URL. It does not bundle a second copy or access any
private messages. A test-only observer on browser API boundaries recorded
connections, frame counts and worker lifetimes. No volume UI or stored
volume. These are functional gates, **not** the full playback matrix.

## Catalog and controls

- `node --test test/media.test.ts test/render.test.ts test/serve.test.ts`:
  42 passed. Single replacement, extra bank, default, order, labels and
  escaping, attribution, bad IDs, duplicate ID, unsafe paths, blank/missing
  credit and missing bank. [Configuration](../../../../README.md).
- [Initial load and clicks](host-first.txt): 71 offline resources; zero bank
  requests until click. MuseScore selected; switched three → experience →
  faded-bk at 6% of the first download. One GET and one output node; only
  the last song played. Switch to piano disconnected the output, terminated
  the renderer and closed the context before the new download worker.
  Correct progress, prior preference retained until success, paused switch
  silent at zero, resume with output. Two total GETs for two banks.
- [Failure and retry](host-fail2.txt): stale preference, HTTP 503, connection
  reset, corrupted payload and HTTP 206 all exercised. No failed entry
  committed. Playing and paused retries, superseded download and refresh
  after failure kept the right intent and last successful preference.
  Denying localStorage writes raised a visible warning without stopping playback.
- [Storage](host-storage.txt): injected QuotaExceededError on Cache.put in a
  test-only wrapper around the built download worker; verified playback and
  storage warning, zero newly saved banks. Corrupted current entry repaired
  from verified legacy bytes and old entry removed. After eviction two tabs
  requesting the same slow bank completed with one HTTP request.

## Releases

- [BiDi offline](offline-ff.txt) and [blocked origin](offline-server2.txt):
  refreshed the controlled page with two saved banks. All 49 MIDI fetched
  and SHA-256 checked against versioned URLs. Previously unheard canon
  played on both banks, glassmoon on piano. No network media or engine
  requests; browser update checks for sw.js could fail without affecting
  playback. BiDi offline rejects forced no-store requests even for cached
  HTML, JS and MIDI; used the application's default fetch in this run.
  Repeated with the origin closing every connection and no-store on every
  track to exclude the HTTP cache.
- [All 98 offline starts](offline-starts.txt): shut down both the site B
  server and Firefox, reopen the disk-backed temporary profile and enable
  BiDi offline before navigating to the music room. Verified 71 release
  entries and two bank entries; compared the 51 media digests against the
  baseline. Checked catalog order and played each track on each bank until
  a new output node delivered nonzero signal. All 98 distinct combinations
  were offline, with the correct selection and preference, no warning and
  one running context. During a switch, the previous node can deliver its
  final pause meter. The played/minimum fields are diagnostic samples, not
  per-song frame totals. These starts do not replace full natural ends.
- [Two live upgrades](host-updates.txt): A and B had different companion
  paths because of packaging changes. C was a local-only rebuild with
  changed player documentation and independent GS bytes at the MuseScore
  path. No modified bank was published. A missing WASM response and then
  mismatched HTML both made B redundant with no controller change.
  Complete B opened in a new tab; C then activated. A was still playing,
  advancing from 24064 to 240640 frames with zero gaps. With the server
  blocked all three WASM URLs streamed and compiled, and A could still
  construct its own renderer on a bank switch. C reused the saved piano,
  fetched only the changed bank, kept the prior digest on corruption and
  retired it only after verified storage on retry. The trailing navigation
  diagnostic followed the last assertion during fixture teardown.

## Declarations and inventory checks

Copied only the player release to a temporary TypeScript 6.0.2 consumer
without source files. Imported createPlayer and the State, PlayerError
and PlaybackStats types from index.js; exercised play(pair), pause, gain,
resume, stats and disposal at compile time. Strict tsc with DOM and
ESNext, no ambient packages and skipLibCheck=false passed both NodeNext
and preserve/bundler resolution. Used a project file for types: [] after
the CLI rejected an empty --types argument.

In a private copy of B, the output verifier initially accepted a modified
sink.d.ts (the empty worklet declaration emitted by tsc). Included it in
the checked set and checked inventory size, without changing any published
file. Repeated node scripts/verify-output.ts: 13 pages and 102 files passed;
a corrupted sink.d.ts and an extra unlisted file both failed, and restoring
the original directory passed. The first attempt needed a link to src
for the existing source checks. The [follow-up npm run check](check-inventory.txt)
passed with CARGO_BUILD_JOBS=1. Recursive diff against B was empty,
sha256sum -c SHA256SUMS passed in the emitted player directory, and
openspec validate build-reusable-wasm-midi-player --strict passed.

## Rebuild and library substitution

[Candidate manifest](site-manifest.txt) and [rebuild results](relink.txt).
The first clean fixture was nested under another Cargo workspace; Cargo
correctly rejected that workspace layout. Moved the isolated checkout
outside the repository. Fresh npm ci, verified crate and zero-fuzz patch;
npm run check passed (92 Node tests, 13 pages, 102 files). Recursive diffs
of the extracted library sources and the entire dist were empty. Locked
release tests repeated with TEST_SF3 and --include-ignored: 19 renderer and
one sink passed. The pinned aarch64-linux dev shell evaluated successfully.
CI configuration is local only; no hosted job or deployment was run.

Unpacked source.tar.gz with a new empty CARGO_HOME. Ran bash relink.sh
(frozen, vendored), then bash bundle.sh using esbuild 0.28.2 and tsc 6.0.2.
Both WASM modules, all ES entries and declarations matched byte for byte.
Reversing the supplied patch recovered the original library src tree
exactly. In a separate extracted copy, changed only OxiSynth's Synth::segment
to multiply each completed left and right mix by 0.5 after the core call.
Rebuilt offline: renderer digest changed, sink digest unchanged. For the
same MuseScore faded-bk input over 196608 stereo frames the maximum absolute
difference from half the original output was zero. The original peak
was 0.08715379. No such attenuation is in the product. Source, library
notices, dates and instructions: [dependency guide](../../../../player/DEPENDENCIES.md).
