# Independent and blog integration, revised release

Release R1, player 607a1c213b. Same source tree and tool versions as the
[reference](baseline.md) except for the documented candidate changes.
Tests on Linux aarch64 with temporary Firefox 161.0.1 profiles,
48 kHz mock output, loopback HTTP, no isolation headers.

## Public use

- Built the checked-in example with `npm run player:example -- <third.sf3>
static/midi/faded-bk.mid`. Its HTML loads a separate module importing
  only the public entry. Served the generated directory in isolation.
  [Results](example-revised.txt): a 503 and retry with GeneralUser, both
  current banks, then the original example file again. No request for
  media on open, no Cache Storage or localStorage data. Trusted clicks
  started, paused and resumed nonzero playback, with a stationary
  suspended context at pause and the cursor advancing on resume. No
  missing frames; pagehide closed every context. No package publication.
- [Check](check-revised.txt) and [isolated npm ci and check](clean-revised.txt):
  same 92 Node tests, 18 renderer tests, two sink tests, 13 pages,
  102 files. The isolated working tree excluded node_modules, generated
  OxiSynth and Cargo targets. `diff -qr` on both published trees was
  empty. npm warned about the esbuild postinstall allow list; no new
  permission was added. The [separate locked run](r1-rust.txt) included
  the third-bank test. [Normalized reference comparison](site-delta-revised.txt):
  49 ordered titles and 51 original media digests, 82 unchanged non-script
  files. [Offline relink](relink-revised.txt): empty Cargo home, frozen
  vendor directory, JS, declarations and both WASM files byte-identical,
  reverse patch compared to the original archive with zero differences.

## Browser results

Following the [host protocol](host.md) on a fresh disk-backed profile:

- [First visit](host-init-revised.txt): no eager download, one shared
  request while choosing the last of three tracks, one output. Playing
  and paused replacements retained intent, and the previous context
  was closed before the new download finished.
- [Recovery](host-fail-revised.txt): 503, reset, corruption, partial body,
  stale and denied preferences, superseded downloads and retry.
  [Storage](host-storage-revised.txt): quota warning with working playback,
  verified legacy repair, and one network request across two tabs.
- [Failed-origin refresh](host-offline-revised.txt): checked all 49
  downloaded MIDI digests, played previously unheard files on both
  banks without asset traffic. [Offline restart](offline-starts-revised.txt):
  stopped the server and browser, reopened the profile, set the context
  offline and checked all 51 inputs and 98 distinct starts. Each required
  the intended bank and file, an active meter, nonzero output, zero
  gaps and exactly one running context. This tests offline availability,
  not full duration.
- Fresh isolated [light](light-revised.txt) and [dark](dark-revised.txt)
  profiles at 320 and 1280 CSS px: keyboard focus, Tab, Enter, Space,
  pointer selection, ordinary and reduced motion passed. Body / button
  contrast 18.10 / 11.28 and 12.43 / 7.85 respectively. [No JS](nojs-revised.txt)
  and [delayed JS](delay-revised.txt) showed all 51 controls disabled
  before handlers, with readable content or loading status.
- [Two staged upgrades](updates-revised.txt): A (607a1c213b) kept playing
  through both failed installations (503 and mixed HTML) and both
  successful updates. The new tab opened B (f5e6bec971). The next reload
  opened C (3d0029ad51). All three matching WASM files compiled while
  the server was refusing requests. A advanced from frame 24064 to
  481280 without starvation, then switched to its own piano renderer
  offline. C reused the piano and retained the previous MuseScore bytes
  on a corrupted replacement. A verified retry alone replaced them.
  B and C are private upgrade fixtures, not releases for publication.
- [Modified-library test](relink-half-revised.txt): in the unpacked
  source only, halved both channels after the final segment of each
  64-frame quantum in OxiSynth. Rebuilt offline. The sink was unchanged;
  the new renderer gave exactly half amplitude on all 196608 stereo
  frames of the MuseScore test. No change to the browser bindings.
