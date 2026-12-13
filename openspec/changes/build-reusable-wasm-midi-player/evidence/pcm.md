# Full stereo render cross-check

Independent of the real-time gate. Node 24.22.2 on Linux aarch64, one
process per bank, same production WASM and input bytes at 48000 Hz.
[Protocol](method.md), [module identity](imports.txt), [98 records](pcm.txt).
In the private harness, run node oracle.mjs MuseScore_General and
node oracle.mjs SalamanderGrandPiano; concatenate the JSON lines in that
order. The two processes completed in 773 s under reduced scheduling
priority. No audio device or browser transport in this experiment.

| Measurement                       | MuseScore General | Salamander Grand Piano |
| --------------------------------- | ----------------: | ---------------------: |
| Distinct scores                   |                49 |                     49 |
| Stereo frames                     |         498725568 |              487948416 |
| Minutes including rests and drain |           173.169 |                169.427 |
| Sample admissions (hits + misses) |            230518 |                 164214 |
| Maximum absolute sample           |          0.523960 |               0.795846 |
| Maximum simultaneous pinned bytes |          91619328 |              374341632 |
| Maximum prepared WASM bytes       |         667025408 |              690290688 |
| Render + lookahead + scan seconds |            401.48 |                 369.62 |

All 986673984 stereo frames were scanned, both channels independently.
No non-finite samples or crossings of full scale. Positive left, right
and difference energy on every pairing. Both maximum amplitudes occurred
on faded-bk. The largest pin sets were three on MuseScore and faded-bk
on piano. Every score reached its end plus at least the specified silence
drain (allowing the final 64-frame quantum). No playback-time page growth.
The two versions of a song can have different frame counts: a voice
or effect can keep sounding beyond the last score tick. Compare the
browser only to the same bank's render.

Field definitions: end is the independently recorded score end frame,
frames includes final drain, first is the first absolute magnitude over
1e-6, left and right are absolute peaks, over counts frames with either
channel at or beyond unity. rmsL, rmsR and side are linear RMS of
left, right and (left − right)/2. vm is WASM bytes after preparation.
The stats array holds peak decoded bytes (including page slack and
retained data from previous songs), peak pinned bytes, hits, misses,
discarded predictions and saturated velocities. elapsed is wall time
in ms for the unpaced render, prediction and sample checks.

## Revised renderer: full sample comparison

[Totals](sample-match.txt). Repeated all 98 unpaced renders twice, with
the rejected and revised renderers respectively, in separate Node
processes pinned to CPU 6 at nice 8. Ran old then new for MuseScore and
reversed the order for piano. Verified SHA-256 of each WASM file before
instantiation. For each track, hash the valid little-endian f32 left
samples followed by the valid right samples **within each block**,
concatenating through the short final block. Do not hash the unused
suffix. Compare ordered names, end frame, actual frames, onset, both
peaks, overs, all three RMS values and all six stats to the original
oracle and require equality between both runs' sample hashes.

- MuseScore [old](old-MuseScore_General.txt) and
  [new](new-MuseScore_General.txt): 49 identical hashes, 498725568
  stereo frames. Render, prediction, scan and hashing 387031 → 384705 ms.
- Piano [old](old-SalamanderGrandPiano.txt) and
  [new](new-SalamanderGrandPiano.txt): 49 identical hashes, 487948416
  stereo frames. Same operations 332531 → 302106 ms.
- No score failed any comparison. No real-time growth within a score;
  the maximum **prepared** linear memory increased by one 64 KiB page
  per bank to 667090944 / 690356224 bytes. See the [separate resident
  comparison](page-comparison.txt). Wall times include contention;
  these are not track playback speeds or controlled CPU benchmarks.

This tests the full renderer, not the transport or the listener's device.
The same R1 renderer therefore preserves the recorded timbre, expression
and releases in [the reference comparison](fidelity.md).

## Long tails

Median time between score end and completion was 1.246 s on MuseScore
and 1.249 s on piano; maxima 26.843 and 4.280 s. Eleven MuseScore tracks
drained for at least ten seconds. This extra time is not starvation: the
renderer continues to submit valid frames until voices stop and the
effect bus stays below 1e-6 for a quarter second. Do not use the bare
MIDI duration as the expected completion time or assume all of this
interval will be audible.

Checked the [original piano zones](piano-releases.txt) rather than
assuming that all release lengths were short. For bank 0 programs 0 and
1, resolve the preset and instrument bags and read releaseVolEnv (38)
in timecents. Convert to nominal seconds with 2^(tc/1200). The ranges
list low key, high key and timecents for values above 4800. Instruments
186 and 188 specify about 0.55 s, while 189 has up to 25.19 s in the
upper register. The event trace includes keys 88 and 89 near the end
of fakelove and key 91 on program 1 near the end of ost. These are
nominal generator values, not measurements of final output amplitude.

[Actual levels on all 11 long tails](tails.txt): repeated those scores
with the production WASM and a smaller 128 MiB decoded test budget to
reduce contention. Required exact equality with the 512 MiB run for
onset, frame count, both peaks, overruns and all three RMS values on
each track. Those comparisons passed. The lastSeconds array gives the
last crossing after score end of −60, −80, −100 and −120 dBFS, or null
when never reached. peakDbFS measures the louder channel in successive
one-second bins, including a possibly partial final bin.

There is a user-visible trade-off. The playing indicator can outlast
practical audibility. The final 11.16–17.91 s of these tracks were below
−120 dBFS: for example, fakelove takes 26.843 s to drain, crossing that
threshold for the last time 8.933 s after the score. Its output then
continues to decay down to about −157 dBFS. This is not a frozen cursor
or an empty queue. Keep the full drain: a momentary low peak cannot prove
a still-releasing voice has no later signal. The user can always replace
the song or bank without waiting for EOF.
