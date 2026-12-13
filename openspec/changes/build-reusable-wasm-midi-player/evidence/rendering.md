# Renderer experiments

## Comparison policy (before optimization, 2026-12-12)

Default scalar reference: release LTO, one codegen unit, no simd128. Candidate:
same sources, compiler and options except fixed simd128. No relaxed math.
Compare identical input bytes, rates, bank, MIDI order, admitted sample IDs,
per-channel frame counts and final drain. Reject non-finite samples, new clipping
or missing tails. Require absolute sample error at most 1e-5 and RMS error at
most 1e-6 for render and gain including odd-length tails. Measure module size,
instructions, elapsed CPU and the 99th percentile of block times. Retain only
measured improvements. This comparison is distinct from the previous engine's
timbral review.

## Voice fixtures

`cargo test --locked --release -p midi-render fixtures::` passed all four
fixtures. The adaptation is isolated in player/oxisynth.patch. It changes
OxiSynth 0.1.0 sample imports to zone-linked handles, normalizes once from
Vorbis floats (including sends), respects signed fine/coarse address offsets,
and keeps voice control periods independent of split mix blocks. The effect
processors still receive a single complete 64-frame bus. No silent voice theft.

- Enumerated all 88 piano keys and 127 nonzero velocities. Each selected a
  left/right pair (types 20/18) at 48000 Hz with matching frame counts. The
  16 measured C4 inclusive velocity maxima were 26, 34, 36, 43, 46, 50, 56,
  64, 72, 80, 88, 96, 104, 112, 120, 127; sample IDs 416–447.
- Compared a periodic signal through the filter and envelope against its
  repeated loop, octave-strided version, and independent four-point midpoint
  interpolation (weights −1, 9, 9, −1 over 16) at half rate. All within 1e-6.
- For starts at frames 63, 64 and 65, the first ramp sample was zero and
  the next nonzero; shifted traces agreed with the start-at-zero fixture.
  Bend, channel pressure, mapped key pressure, expression and pan left the
  prefix unchanged and changed the rendered suffix. Low-pass attenuation,
  CC64 sustain, pedal-up release, reset, chorus, reverb and the post-release
  reverb tail were measured in the rendered samples.
- In three.mid the first Note On is at frame 156000 (3.25 s at 48 kHz).
  The previous sequencer defaults to skipping to that event. The new renderer
  preserves the leading rest, so report command readiness separately from
  first nonzero audio. Both banks rendered nonzero stereo after that rest.

## Residency and prediction

The locked release suite (19 passed including the third bank) exercises
rollback after zero, one and two reservations, pinned eviction refusal,
mandatory failure with only one stereo side available, prediction stopping
under pressure, cancellation partway through a page chain and reuse after
release. Eight simultaneous piano notes under the pedal followed by a new
key during release produced byte-identical stereo with and without lookahead,
including drain. Pinned bytes remained through pedal-up release, then fell to
zero. No whole-preset decode. Control and audible cursors are separate.

The decoded budget is a fixed set of 64 KiB pages, counting slack on each last
page. A pending decode holds a reservation and is not published until complete.
The last Arc pin must go away before a slot is reusable. The pending list
clears on both ordinary failure and success; active voices keep independent
references. This replaces a custom generation table and DropGuard. 512 voice
slots, per-sample metadata and pending vectors are reserved before rendering.
A 16 MiB allocator reservation is released before playback for decoder scratch.
Check memory.size after every render or predictive slice (up to 32 packets),
not just at the end. A changed page count is an error, not hidden growth.

At 256 MiB, 2 s prediction, 48000 Hz and 2110 blocks of 1024 frames from
three.mid, scalar and SIMD retained 5606 WASM pages for MuseScore and 5961
for Salamander. Decoded/pinned peaks were 49283072/21889024 and
208928768/55967744 bytes. Both configurations yielded 438 and 234 layer hits
respectively with no synchronous misses. Browser workload checks remain separate.

## Fixed SIMD results

Node 24.22.2, Linux aarch64. Release builds alternated order. Each render
observation included synchronous prediction through its horizon, not just
a single prediction slice. Two runs per build, per bank. Sink ran four times
per build, 50000 blocks per run, consumers of 127, 129, 128, 128, 257 and
255 frames, alternating 239-frame ramps and steady gain. Compared all render
samples and the first 125 blocks of each gain run. Measurement logs:
[AB](render-ab.txt), [BA](render-ba.txt), [gain](gain.txt). The initial AB/BA
sink used plain loops; no f32x4 gain was emitted. The final gain runs use
explicit fixed intrinsics, scalar tail and unchanged ramp math.

| Path       | Scalar CPU s |  SIMD CPU s |   Scalar p99 ms |     SIMD p99 ms |
| ---------- | -----------: | ----------: | --------------: | --------------: |
| MuseScore  |  1.193–1.213 | 1.145–1.150 |     0.477–0.478 |     0.442–0.443 |
| Salamander |  2.014–2.019 | 1.915–1.954 |   34.982–35.005 |   33.203–33.212 |
| Gain       |  0.100–0.126 | 0.071–0.100 | 0.00358–0.00471 | 0.00313–0.00321 |

Both render runs compared 2160640 frames/channel per bank, with identical
samples, no NaN, infinity or clipping, zero maximum and RMS difference.
Peaks: 0.062322 and 0.127282. The gain comparison (128000 frames/channel)
also had zero peak and RMS error, peak 0.997938. WABT 1.0.39 wasm2wat found
no v128 in scalar modules, 27 f32x4.mul and 17 f32x4.add in the optimized
renderer, 6 f32x4.mul in the sink. Bytes scalar → SIMD: 423408 → 427341 and
19569 → 19777. Retain fixed SIMD for both. No relaxed SIMD or shared memory.

## Native stress follow-up (supersedes initial capacity and mix settings)

A preliminary 98-pair stress pass found **nine errors**. At 256 MiB
Salamander exhausted the cache in faded-bk.mid. Four MuseScore arrangements
exhausted 512 voices. Four MuseScore runs hit non-finite output with the
early split-block filter. This run is diagnostic, not acceptance. Replaying
the affected tracks after fixing the filter coefficient countdown and using
voice-relative control ticks eliminated the non-finite errors. At 512 MiB
faded-bk.mid needed 374341632 pinned bytes, conclusively excluding 256 MiB.
The other failures persisted at 512 voices: a live dump in experience.mid
showed 506 sustained and four on voices, not unreferenced cache entries.
Use 4096 reserved voices, never stealing one to fit another note.

The denser mix reached 1.591691 with the library's 0.2 gain. Use constant 0.1
synthesis headroom on both banks, retaining the same source release threshold.
The independent manual output gain still defaults to 1. No automatic leveling.
All nine cases plus the other bank's faded-bk.mid then finished on the
native renderer. Peak 0.795846, no non-finite samples. [Replay data](replay.txt):
bank, file, end-of-score frame, final frame with tail, peak, pinned bytes,
decoded bytes, misses, hits, discarded, wall seconds. These results do not
replace the full Firefox gate.
