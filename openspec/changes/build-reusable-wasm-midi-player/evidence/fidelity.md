# Matched recordings and event comparison (6.2)

Firefox 161.0.1, mock cubeb, 48000 Hz stereo, 2026-12-12. Reference:
isolated working-tree build. B: [candidate manifest](site-manifest.txt).
These are objective comparisons, not subjective listening approval.

## Score and rendering

Compared the Rust Score dispatch list with spessasynth_core 4.4.9
BasicMIDI track events sorted stably by tick, converting ticks with
midiTicksToSeconds at 48000 Hz. Treated velocity-zero note-on as note-off,
discarded release velocity (not a synthesis input) and saturated the
77 documented over-range note-ons at 127. Compared status including channel
and both data bytes in order, before either renderer's block quantization.
[Per-file results](event-trace.txt): 254477 channel messages in the originals
plus 97 in the control; no count, order, value or channel mismatch. Maximum
time difference below one frame (integer floor vs floating point). The three
system resets are counted separately; [reset and controller fixtures](rendering.md)
cover the synth side. The control adds key and channel pressure, absent from
the originals. This measures scheduled events, not physical speaker latency.

## Method and level

A test-only stereo worklet tapped the node immediately upstream of each
AudioDestinationNode. Its parallel output was silent. No analyser downmix
or lossy recording. Kept both individual float channels; no hardware output.
Captured 12 s after first signal for three and faded-bk (four recordings per
track), plus a [control MIDI in hex](quality.hex) supplied in place of a
single test fetch on both hosts, never written over the originals. The
control uses 480 ticks per quarter at 480000 µs per quarter. The recorder
delivered 4096-frame chunks until suspension or a 23 s observation window.

[Raw level and segment statistics](recordings.txt) align the first channel
sample above 1e-6 absolute magnitude. Whole-window RMS and channel levels
are in dBFS. Segment numbers are dB relative to that recording's RMS;
pan is 20 log10(left RMS / right RMS). The original full-scale overruns
are measured on the float bus, not after device clipping.

For listening, scaled each whole recording **offline** by one positive
constant, matching pair RMS over the first 907200 control frames or 576000
music frames from onset, with the larger scaled peak limited to 0.8 by
the common target level. No compression, EQ or per-note adjustment.
[File, frames, raw RMS, factor, matched RMS, peak, SHA-256](matched.txt).
The 12 comparison WAVs are in the local test workspace's listening/
directory, outside the site. Runtime master volume stayed at unity.

## Findings for review

- B is quieter at unity: 13.34–14.19 dB lower RMS on these excerpts. This
  is fixed mix headroom, not level normalization. In the first 12 s of
  piano faded-bk the old float path exceeded unity on 1733 frames (peak
  1.6144); B peaked at 0.2818. No non-finite samples, full-scale crossings
  or collapsed stereo in the B excerpts. Do not compare at the same
  device setting without accounting for the level change.
- C4 at the 16 piano layer upper boundaries, 365 ms notes 700 ms apart:
  all 16 attacks increase in level in both paths. First-to-last spans
  44.90 vs 45.01 dB on piano and 22.12 vs 22.29 dB on MuseScore. Largest
  relative attack RMS change 0.42 and 0.33 dB respectively. See also the
  [88 by 127 zone test and exact Hermite checks](rendering.md).
- The 20-note staggered pedal chord begins at 11.2 s. All keys are released
  before 12.03 s; pedal-up at 12.60 s. B held/release levels are +4.93 /
  −20.90 dB on MuseScore and +4.66 / −19.52 on piano, versus +5.17 /
  −20.65 and +4.74 / −19.94. In the original dense faded-bk excerpt the
  largest one-second relative level differences were 0.85 and 1.01 dB.
- Drum program 127, keys 36, 38, 42 and 49 at 14–16 s: both MuseScore
  paths sound all four, within 0.23 dB in these windows. The old piano
  path was silent on all four. B plays them as piano, an intentional
  difference required by the single-bank contract.
- The controller passage changes program, pan, effects, pitch, pressure
  and expression. Stereo balance and release color differ: MuseScore pan
  moved from +4.46 to −1.24 dB in the reference and +6.28 to −6.02 in B.
  Final note-off at 18.90 s; last observed signal in B at 22.68 s on
  MuseScore and 19.49 s on piano. The reference suspended near 19 s.
  The MuseScore capture window did not establish natural end. B preserves
  the 3.25 s opening rest in three; the reference skipped ahead. Aligned
  three shows larger differences in the quiet intervals (up to 2.91 dB
  on MuseScore, 1.11 on piano), not missing events.

## Final SIMD repeat

[Scalar first](vpair1.txt), [SIMD first](vpair2.txt), [instructions and
sizes](v-inspect.txt). Same vendored source, target, 4096 voices and fixed
0.1 synthesis gain. Compared the shipped WASM against -simd128 on three
using the same 256 MiB test budget, 2110 blocks per bank. Zero peak/RMS
error, identical cache counters and stable memory. 50000 sink calls with
varying pulls and ramp tails; first 125 blocks compared numerically.
Both CPU orders favored SIMD; p99 varied (MuseScore 0.335–0.429 ms SIMD
vs 0.360–0.364 scalar, piano 24.93–25.03 vs 26.26–26.35). These include
draining the whole prediction window per iteration; production yields
after a slice. SIMD adds 3933 and 208 bytes respectively.
