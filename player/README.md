# MIDI player

Serve the player directory as a unit under any base path on HTTPS or
localhost. Serve JavaScript as a module and both WASM files as
`application/wasm`. Firefox 161 or later; no cross-origin isolation, shared
memory, service worker or native synthesizer. The public entry is index.js;
ship the companion files beside it. See [dependencies](DEPENDENCIES.md).

Every bank uses eight-tap Lanczos-4 at or below unity stride. Faster
reads use a rate-dependent low-pass kernel (16 taps, 32 above 2×) even
at integer positions to suppress aliasing before decimation. The renderer
preserves the original pan and stereo placement without extra widening
or bank-specific effects.

## Build and distribution

At the checkout root, run `nix build .#player -o result-player`.
Nix resolves the pinned toolchain and dependencies and packages both WASM modules and the ES bindings. Run
`nix flake check --no-update-lock-file` before distribution for strict
checks, tests and a relink from the shipped sources. Copy
**all** of `result-player/`, including SHA256SUMS, notices.txt and
source.tar.gz. The archive contains the Rust workspace,
vendored dependencies, TS sources with resolved compiler settings and
[offline relink instructions](DEPENDENCIES.md). Keep notices up to date. Serve the directory at a new URL after changes;
never mix companions from different builds. No network imports or Nix
runtime are needed by the browser.

## Standalone example

Use two nonempty files you have permission to play. Supply them **after**
building so private media is not copied into the Nix store:

```sh
nix build .#example -o result-example
demo=$(mktemp -d)
cp -R result-example/. "$demo/"
chmod u+w "$demo/demo"
cp /path/to/instrument.sf3 "$demo/demo/instrument.sf3"
cp /path/to/song.mid "$demo/demo/song.mid"
```

Serve `$demo` with a static HTTP server on localhost and open `/demo/`.
Try Pause, Resume and Replay. To compare banks replace just the SF3 and
reload. The demo uses the unchanged release in `web/`. Keep this directory
private unless you have distribution rights and include all credits.
The example source is in `player/example/`, not required by the player.

In a page with an external module next to the media, start from a click:

```js
import { createPlayer } from "../web/index.js";

const player = createPlayer({ onError: console.error });

async function bytes(path) {
  const response = await fetch(path);
  if (response.status !== 200) throw new Error(`Cannot load ${path}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

export async function start() {
  await player.activate();
  const [soundFont, midi] = await Promise.all([bytes("./instrument.sf3"), bytes("./song.mid")]);
  await player.play({ soundFont, midi });
}
```

Call `start()` in the gesture and handle rejection. The runnable example
also demonstrates state feedback, retry, page cleanup and history restore.

The host owns the files, their licenses and all download and cache policy.
Change the first URL or supply different selections to use a different
compatible bank. If both buffers are ready on click, activation is implicit:

```js
const player = createPlayer();
await player.play({ soundFont: sf3, midi });
```

## Contract

- Supply distinct, nonempty ArrayBuffers (SF3 up to 256 MiB; MIDI up to
  8 MiB). Submission snapshots MIDI immediately and takes ownership of the
  **SF3 only**. Rejected inputs do not change playback. Once submitted,
  the bank stays detached even on an activation or parsing error. Fetch
  fresh bytes for another bank attempt. A malformed score leaves the
  prepared bank available.
- Call `activate()` during a user gesture before waiting for downloads.
  `play(pair)` resolves at playback start after priming, not at completion.
  Observe `onState` for state transitions including `ended`. Leading rests
  count as playback. Rejected promises identify the cause in `error.code`;
  `onError` reports failures outside pending commands.
- `await player.pause()` stops consumption without draining. The unplayed
  queue, including a partial block or final tail, stays intact.
  `await player.play()` resumes or replays from the beginning after completion.
  For a new song, `await player.setMidi(midi)` then `await player.play()`.
  A newer selection cancels an outstanding command with AbortError.
- `clearSoundFont()` silences and releases the bank immediately, retaining
  MIDI and play intent. Call it before awaiting new media. After activation,
  `setSoundFont(sf3)` loads a bank alone or restarts retained MIDI at frame
  zero, paused if not playing. Only the supplied bank participates. Resolve
  requested bank and program first, then the standard kit for missing drums,
  bank-zero program, bank-zero piano, and finally the first usable preset
  ordered by bank and program. Empty key ranges stay empty.
- If the host chooses the next song itself, use
  `await player.clearSoundFont({ forgetMidi: true })` **before** the
  lookup. This also clears the old MIDI and play intent. Then await
  `setSoundFont(sf3)`, set the latest MIDI and call `play()` only if
  requested. A previous song cannot briefly restart during the switch.
- `setVolume(gain)` sets a finite linear gain from 0 to 1 on both output
  channels. Default 1. A short ramp affects queued audio too; muted playback
  still advances. The optional score estimate and its API are removed.
- `await player.seek(seconds)` seeks within [0, durationFrames / sampleRate]
  while ready, playing, paused or ended. A seek preserves play intent.
  Recent stereo blocks are reused. Earlier positions rebuild the sampler
  from the beginning; later positions render forward silently. Another
  seek supersedes the first. Wait for completion or handle AbortError.
  `onProgress(stats)` reports absolute played and rendered frame positions.
  Release tails may run past the end of the score.
- For a louder range, use `createPlayer({ boost: 3 })`. A finite multiplier
  from 1 to 64 sets full-scale gain. At 3× boost, volume 1/3 requests unity and
  1 requests +9.54 dB before protection, not three times the perceived
  loudness. Boolean `true` still selects 2×; `false` or omission selects
  unity. Invalid multipliers throw an input error at creation.
  The Rust sink looks ahead in already queued audio
  and limits both channels together to target a 0.98 sample peak. It does
  not measure inter-sample peaks or normalize songs. The ordinary player
  does not apply gain protection to unboosted unity output.
- `stats()` returns a frozen snapshot
  including gaps, queued minimum (null until observed), played frames and
  memory high-water marks. WASM memory includes much more than decoded PCM.
- `dispose()` returns one cleanup promise and is terminal. A host must cancel
  its own I/O and prevent stale responses from initiating new commands.

## Timing and migration

Keep one player for a playlist. Song and bank replacements reuse one
audio context and stereo output, not the previous audio. Clearing or
changing a bank disconnects immediately and terminates its renderer.
Dispose when leaving the page, not on every selection. Closing a context
releases the device but does not guarantee immediate garbage collection
of worklet objects in Firefox.

The byte API is unchanged. Pass just the gain to `setVolume`. Unlike the original candidate, pause no
longer plays through the queue. Wait for `ended`, not `pause()`, if
completion matters. On a bank change, call `clearSoundFont()` before
starting your download; on a song-only change use `setMidi()`. Replace
the entire release together. Internal Worker and worklet protocols
are private and must not be mixed across builds.

At 48 kHz playback starts with 57 × 1024 frames (1.216 s of music, not
a fixed wall-clock delay) or the complete remainder. The producer works
ahead to 152 blocks, retains 304 including these and can predict samples
2 seconds ahead. After starvation, `buffering` holds until the same
start threshold. `interrupted` signals a non-running context during
playback; call `play()` from a gesture if it does not resume. Controls do not wait behind
the reserve. A queue cannot compensate indefinitely for a machine
rendering more slowly than real time.

Use `stats()` for diagnostics, not a sample-accurate UI clock. At 48 kHz,
divide frame counts by 48 for milliseconds. `playedFrames` tracks position,
including seeks, rests and muted playback. `underruns` counts contiguous
starvation episodes and `missingFrames` their total length. Silence is
inserted without skipping ahead. `minimumQueuedFrames` includes early
refills but excludes intentional final drain. `longestRenderMs` and
`longestPredictionMs` are individual calls, not scheduler delay. A
`cacheMisses` increase means synchronous decoding, not necessarily a gap.
For activation failure retry on a new gesture, for a MIDI error replace
the score, and for an output or timeout failure submit fresh bank bytes.
A capacity error may require a less demanding arrangement or bank.

## Supported media

Type 0/1 MIDI, metrical and SMPTE timing, up to 256 tracks, 500000 events
and four hours. Channel events, tempo, GM/GM2, GS and XG resets, unity
master volume and centered balance. An otherwise valid Note On with
over-range velocity 128–159 saturates to 127; see saturatedVelocities.
Other unsupported system commands are rejected.

SF3 version 3 with individually addressable mono Vorbis streams, including
paired left/right instrument zones. No SF2, ROM, embedded stereo Vorbis,
or predecoded whole-bank import. Maximum 16384 streams and 8388608 frames
per stream. Bound metadata and zone expansion. Pending, sounding, sustained
and releasing layers share a 512 MiB decoded-page pool, separate from
compressed input and decoder scratch. A capacity failure stops playback;
no layers, channels or active voices are dropped to fit.

The sampler compiles at most 131072 regions, with up to 13 modulator records
per input zone and 4096 simultaneous mono voices. Key and velocity select
layers before synthesis. Local instrument routes replace global and default
routes, including explicit zero amounts; preset contributions add once.
The default velocity response is quadratic in amplitude. No second velocity
gain or sample normalization is applied. A bank's own quiet recordings
stay quiet.

The engine supports continuous and held loops, band-limited sample
reads, key-scaled volume and modulation envelopes, modulation and vibrato
LFOs, low-pass filtering, pan and shared chorus and reverb sends. CC64 and
CC66 hold notes, RPN 0 sets bend range. Controller changes update live pitch,
filter, level and sends; sample windows and envelope times are latched at
note start. CC123–127 release keys subject to the pedals; CC120 cuts voices.
Hardware receive modes are not emulated. Reserved generators, linked
modulators, unknown sources and unsupported destinations are errors.
This is not a full General MIDI or SoundFont conformance claim.
