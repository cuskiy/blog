For the current player see [section 8](#interactive-sampler--controlled-comparisons) and the [final results](#after-c67a6d9504). The earlier transport below is historical.

# Revised transport (5A.2)

[Rejected trials and protocol](diagnosis.md). Tests use the revised
[executable identity](r1-runtime.txt), not the older candidate. Release
documentation changes the source archive and hence the directory name;
check the five binaries separately. Primary target: Firefox 161.0.1,
48 kHz stereo mock cubeb, no shared memory. These tests do not simulate
physical output latency or replace the real-time gate.

## Refill and pause

Repeated the same 64-interval delivery throttle on cores 4–7, without
changes to the throttle duration or song bytes. The steady reserve
reached 76 blocks. The worklet consumes once 19 blocks are available;
the number of blocks dispatched before the first observed nonzero
cursor can be higher, since several messages can reach it between
callbacks. Depth below is measured before accepting block 304.
[Original](paced-before.txt) and [revised](paced-after.txt) summaries.

| Song             | 64 intervals ms, before → after | Gaps   | Missing frames | Frames left after burst |
| ---------------- | ------------------------------- | ------ | -------------- | ----------------------- |
| silent-afternoon | 2075 → 2073                     | 28 → 0 | 15360 → 0      | 42496                   |
| faded-bk         | 2081 → 2063                     | 29 → 0 | 15872 → 0      | 43520                   |
| experience       | 2073 → 2060                     | 28 → 0 | 15360 → 0      | 43520                   |

Each recovered to 76800 frames before a refill. The transfer pool
remains bounded. Under [deliberate starvation](injection-revised.txt),
a 680 ms Worker stall caused zero gaps. A 1950 ms stall caused exactly
one episode with 15872 missing frames. Valid playback advanced from
192512 to 240640 on recovery without a second gap.

[Ten pauses](latency-revised.txt) took 0–12 ms (rounded wall clock)
instead of 384–405 ms; AudioContext time advanced 11–21 ms instead of
395–405 ms. Resume took 39–51 ms. The [tail test](tail-pause-revised.txt)
acknowledged pause in 6 ms at frame 74240 of 85440, held for 400 ms and
resumed to exactly 85440 frames, once. [Rapid intent](rapid-revised.txt),
[lifecycle](lifecycle-revised.txt) and [faults](fault-revised.txt)
passed on the revised player. Commands that raced an error or replacement
did not leave a pending transport or replay obsolete audio.

## Unforced efficiency-core replays

[Old timings](trace-base-e.txt) and [new timings](trace-r1-e.txt):
identical trace protocol, three full sequential plays in Firefox on
CPUs 0–3. All six ended with no gaps, no missing frames or player errors.

| MuseScore        |   Frames | Start / first signal ms | Minimum frames | Minimum before refill after first full reserve | Render calls, ms before → after | Prediction ms |
| ---------------- | -------: | ----------------------: | -------------: | ---------------------------------------------: | ------------------------------: | ------------: |
| silent-afternoon |  7217664 |               327 / 398 |          18432 |                                          69632 |                   82097 → 76385 |           957 |
| faded-bk         | 10774656 |               224 / 294 |          29696 |                                          76288 |                  97771 → 105092 |          1238 |
| experience       | 15017984 |                84 / 155 |          36352 |                                          74240 |                   90558 → 73167 |           936 |

To measure sustained depth, take the minimum pre-push queue starting
at the first pre-push reading of 76800 frames (block indices 89/78/77).
The ordinary minimum includes the early fill. Synchronous misses were
14/8/0 rather than 2/6/0. On silent-afternoon these all occurred through
block 82: the producer serviced credits for the larger reserve before
predicting. Total admissions and output length stayed unchanged.

Other tests on the same machine included unpaced comparison on CPU 6.
This is not a controlled CPU speed comparison: faded-bk render time
**increased** about 7.5% in this run. The new trace saw minima of
200512/191216/210992 KiB available memory. The last two runs measured
107557/75141 ms of Worker runtime, 247/3633 ms runnable wait and
1764/2452 major faults. No Worker ID spanned both endpoint samples
for the first song, so do not interpret its empty scheduler summary
as zero. The available headroom, not the average speed alone, matters.

## Deterministic checks

- [Locked native tests](r1-rust.txt): 19 renderer tests including the
  private third bank, two sink tests. The half-rate Hermite fixture now
  crosses a real page seam. The reserve test checks every sample from
  the initial full ring across 64 late refills and the final drain.
- [Production WASM sink with a test port](sink-revised.txt): exact
  two-episode/121-frame starvation accounting, stale song and command
  rejection, partial blocks, 240-frame gain ramp, mute, a 33-frame
  short song and refusal of a 153rd credit. A pause 345 samples into
  a block retained all in-flight data through EOF and a stale pause
  could not override a newer resume. The first adaptation of the test
  harness accidentally consumed 2152 rather than 240 gain-ramp frames;
  corrected the test inputs, not the player, before the recorded pass.

# Interactive sampler — controlled comparisons

## Before (d1b342d790)

Never open the system device. A private PulseAudio daemon with no startup
configuration, one Unix socket and only module-null-sink at 48 kHz; no
/dev/snd. Firefox 161.0.1, Linux ARM, affinity CPUs 0–1. No song assets.
Serve the installed modules on loopback. Use format 0, 96 PPQN, 120 BPM.
Each half-second: pedal down, CC11 = 100/110/120 cycling, bend MSB =
64/76/88 cycling (LSB zero), keys 48 55 60 64 67 72 76 79 at velocity
84/96 alternating. Release keys at tick 60, pedal up every other group
at tick 96. 32 groups plus 1 s rest. Compare with the same boost (4.5),
no correction. After 2.4 s foreground, activate another tab for 4.1 s
and run one CPU-bound JS loop on CPU 0 for 4 s. Return for 0.7 s and
pause, dispose. Browser process deadline 56 s; inspect state and counters,
not perceived output. This is not a real lock screen or an OS suspension.

| Bank       | local fetch / play acknowledgement ms | max render ms | min queue frames | gaps / missing | renderer WASM bytes | peak decoded MiB |
| ---------- | ------------------------------------: | ------------: | ---------------: | -------------: | ------------------: | ---------------: |
| MuseScore  |                            150 / 2168 |           387 |            22656 |          0 / 0 |           602603520 |           20.875 |
| Salamander |                            158 / 2561 |           603 |                0 |       1 / 5888 |           656474112 |            87.25 |

The piano starvation was already present at the first **visible** sample,
before contention. No new gaps hidden. Context running in both samples,
closed on disposal. No dependency on a streaming network. A single producer
turn exceeded the old 405 ms prime; this does not identify which exact turn
ran across an empty FIFO. Delayed delivery and tab suspension are separate
faults. Test them separately. ps aggregate RSS samples front/hidden (KiB):
565904/440096 and 287648/293584 (Firefox and direct children, shared pages
can be counted more than once; whole-second CPU snapshots too coarse for
short comparison). Use process.cpuUsage for the isolated renderer.

## Bank alternatives

Checked [SoundFont 2.04](https://www.polyphone.io/doc/files/sf_specifications_v2.04.pdf),
[GeneralUser GS v2 license](https://github.com/mrbumpy409/GeneralUser-GS/blob/main/documentation/LICENSE.txt),
[Debian FluidR3](https://packages.debian.org/trixie/fluid-soundfont-gm) and its
[SF3 conversion manifest](https://morphazoid.com/assets/sound-fonts/provenance.json).
Count actual phdr and shdr entries excluding terminal rows. Linked sample
headers are not a count of stereo presets; ensembles can use independent
panned mono zones. No new bank distributed.

| SF3                                   |    bytes | presets / bank 0 / bank 128 | samples / non-mono headers |
| ------------------------------------- | -------: | --------------------------: | -------------------------: |
| MuseScore General (MIT)               | 39900972 |              309 / 128 / 37 |                 1246 / 146 |
| GeneralUser GS, historical 2.0.3 beta | 14051314 |              287 / 128 / 13 |                    920 / 0 |
| FluidR3 GM 3.1 (MIT, Vorbis q5)       | 24197264 |              189 / 128 / 31 |                   1418 / 2 |
| Salamander                            | 98840468 |                   1 / 1 / 0 |                  960 / 960 |

FluidR3 GM from the above conversion fails unmodified indexing: sample
0 Gun (right, 11025 Hz) links to 1 Orchcrash(L) at 32000 Hz. Do not
strip the check, edit sample identities or claim an audio comparison.
GeneralUser GS permits software use but the author explicitly notes
uncertain sample provenance. Evaluate the local file only (SHA-256
6a3e362d2737a8d6b1e4edf2a301c66db7b9dba8e42bca26fb913f32c6d6d0f1).

Node 24, production render WASM, 512 MiB page budget, 12 s deadline per
bank, at most 204 × 1024 frames per fixture, 2 s prediction, raw stereo.
Steps: middle C every 0.5 s held 60 ticks, velocities 24 40 56 72 88
104 120 127. Chord: first six groups above and 1 s rest. Band: programs
40/56/73/0 with F4 at 100 and snare 38 at 92, each half-second. CPU
(user + system ms, includes harness) / decoded peak MiB for each run
in one bank session. Side fraction = 10 log10(sum((L-R)²)/2/sum(L²+R²)).
Measure attacks over 20 ms; step RMS over first 250 ms of each note.

| Bank        | steps CPU/peak | chord CPU/peak | band CPU/peak | step RMS range dBFS | chord side dB | band side dB |
| ----------- | -------------: | -------------: | ------------: | ------------------: | ------------: | -----------: |
| Salamander  |      522/45.25 |      846/126.5 |             — |    −82.86 to −36.47 |         −3.63 |            — |
| MuseScore   |       216/4.75 |      656/23.13 |      56/23.81 |    −80.95 to −56.38 |         −8.26 |       −25.91 |
| GeneralUser |       105/0.25 |       240/2.06 |       91/2.63 |    −74.90 to −57.79 |        −18.13 |       −31.86 |

GeneralUser is a meaningful download and memory alternative but has fewer
kits and a narrower measured piano response (17 vs 25 dB, last three
steps within 1 dB), less side energy here and no proven clarity advantage.
These are level-independent differences, not ratings. Keep MuseScore;
preserve its original files and notices. No recommendation inferred for
different arrangements.

## After (c67a6d9504)

2026-12-13, aarch64-linux. These are installed player directory IDs, not
Git commits. SHA-256 of `midi_render.wasm` / `midi_sink.wasm`:

```text
d1b342d790  7c179dc089be2b30e52955a21232cdfb5e1e670aac1f9baad55ef2e079225831
            cb2e90d10ee4ecc1298cc52b6e3ce68154ad19d9ff356663d2c54cfed01b39d0
c67a6d9504  e1defe6ca5a2aebc67de750ef4c79917bb57db4dd09a4bdb61cd3e292b9eae69
            41463c3c87d37cff4289de1199ae2c098aaf670781ead391b4189e70d0c7129c
```

### Timing and resource cost

Repeat the 8.1 foreground / hidden-tab test above with the new release.
Milliseconds from `play(pair)` to `playing` exclude the preceding local
fetch. Neither time measures speaker latency. Final run, one observation
per bank, not a percentile:

| Bank       | fetch / play ms | max render ms | min queue frames | gaps / missing | renderer WASM bytes | peak decoded MiB |
| ---------- | --------------: | ------------: | ---------------: | -------------: | ------------------: | ---------------: |
| MuseScore  |      190 / 2129 |           362 |            57472 |          0 / 0 |           604110848 |           20.875 |
| Salamander |      145 / 3138 |           531 |            60544 |          0 / 0 |           658046976 |            87.25 |

Both contexts stayed running, including while hidden, then closed on
disposal. No discards. Aggregate RSS front/hidden (same caveats as above):
635952/400992 and 391328/395328 KiB. The piano paid 577 ms more startup
for the larger prime; the observed 123 ms gap did not recur. This does
not prove that all previously reported stalls had this cause.

For steady work, pin Node to CPU 1. Prepare both releases separately,
warm each with the six-group chord, then run ABBA BAAB without prediction
or file I/O in the timed region. All synchronous cache miss counts were
zero. Median process CPU ms per render (four samples each), followed by
new CPU time as a fraction of the rendered duration:

- MuseScore, 208064 frames: 971.52 → 952.16 ms (22.0% of one core).
- Salamander, 204032 frames: 531.62 → 573.44 ms (13.5%, **+7.9%** CPU).
- GeneralUser, 208896 frames: 295.38 → 288.48 ms (6.6%).

The small reductions are not evidence of a general speedup. The filter
tables add about 1.5 MiB to renderer memory. The 512 MiB limit applies
to decoded pages, not WASM capacity or browser RSS. History costs 2.375
MiB at 48 kHz (304 stereo blocks including the future queue), at most
4.75 MiB at 96 kHz. One 152-block transfer pool at 48 kHz, a 57-block
prime or complete remainder and two seconds of sample prediction. No
full-track cache. A distant seek may be expensive: jumping from near the
start to 16.45 s took 4095 / 2327 ms (MuseScore / Salamander).

### Waiting, seeking and cancellation

- Instrument the installed Worker and worklet in Node with a MessageChannel,
  wrapping just `render` and `predict` to count calls. At full reserve all
  three banks stopped at 152 render and 115 prediction calls, unchanged
  for another 220 ms and stationary for 200 ms on pause. Compare 70003
  initial frames, then up to 31233 frames per seek at positions 53721,
  512313, 471187, 21101 and 816000 with independent continuous unity PCM.
  Exclude the final partial block from the tail comparison. The two recent
  hits required zero new renders to bind; forward, cold rewind and score end
  required 281, 21 and 625 respectively. Maximum absolute error **0** on
  both channels: 210423 / 206327 / 220663 frames for MuseScore / Salamander
  / GeneralUser, including pedal, bend, expression and release.
- In isolated Firefox stall only the MuseScore producer with a timed Worker
  busy loop. 710 ms: no loss. 3990 and 4080 ms: exactly one `buffering`
  transition each, 53760 and 87040 missing device frames. The musical
  cursors held at 278528 and 434176 until `playing` resumed. The sink tests
  also cover partially consumed buffers, late deliveries and exact restart.
  A forced `AudioContext.suspend()` instead reported `interrupted`, with
  zero cursor advance and no new gap. Re-activation restored playback.
- Separate 4500 ms stall: 420 ms into buffering request 1.25 and 2.875 s
  together, then 1.75 s. Formerly only the first 128 missing frames survived
  a seek. Now the first request cancels, the second wins, and a single gap
  with 22400 missing frames survives both jumps. `setMidi` starts at 0 / 0.
- Pause acknowledgements were 7 / 3 ms, 5 / 5 ms near the end. Positions
  held across pause and resume. Natural ends were at 832064 / 828032,
  beyond the 816000-frame score. Resume took 1762–1852 ms; an empty context
  on this same virtual output took 1743–1818 ms. Do not attribute all of
  that time to rebuilding the queue. No physical latency measurement.
- A paused retarget from 15 to 1.25 s no longer treats cancellation as a
  retryable failure. Rapid replacement left one active Worker and one
  output, then zero Workers and a closed context on disposal. Invalid MIDI
  allowed retry with the retained bank. A simulated first bank HTTP 503
  exposed retry; after retry and saving both banks, stopping the server
  and refreshing allowed both to start offline (72 shell entries, 2 banks).
  The loopback fixture mapped all MIDI paths to one generated score and
  adjusted **only the served test copy** of its service-worker digests.
  Installed artifacts were verified separately. No catalog playback.

### Fidelity, independent of volume

[Design and alternatives](../design.md) and [reader tests](../../../../player/render/src/fixtures.rs).
Direct integer decimation folded the high probe onto the wanted tone at
full level. Use 8 taps up to unity, 16 for strides above 1 through 2 and 32
above 2. This avoids charging every voice for the longest filter. At 48 kHz,
measure each cosine independently against a native 12 kHz reference through
the same filter and envelope, frames 512–3999. At 2× (6 / 18 kHz) the wanted
level changed +0.0330 dB, the fold measured −45.970 dB. At 4× (3 / 9 kHz):
+0.0333 / −46.284 dB. Both meet the 0.1 / −40 dB gates. DC through loop
seams at 44.1, 72, 96 and 192 kHz stayed within 1e−6 of native. Tests also
cover page edges, attack at frames 63/64/65, pedal release into a recorded
tail, channel independence and filter response. These discrete probes do
not characterize the entire transition band or extreme ratios.

Use the raw render before either master gain. Sweep velocities 1–127 on
middle C in groups of at most 32, sends off, CC120 every 125 ms. First
100 ms stereo RMS in dBFS matched the baseline to 0.001 dB at every step.
Largest adjacent changes below refer to destination velocities 24–127.

| Bank        |      v3 |    v24 |    v64 |   v127 | min / max step dB |
| ----------- | ------: | -----: | -----: | -----: | ----------------: |
| MuseScore   | −104.94 | −79.65 | −67.70 | −55.00 |     +0.11 / +3.54 |
| Salamander  | −118.43 | −82.31 | −54.28 | −36.09 |     −0.22 / +4.56 |
| GeneralUser | −105.36 | −74.34 | −61.68 | −57.00 |     −1.83 / +0.65 |

MuseScore selects no piano region here at 1–2. The other banks can have
non-monotone layer boundaries. Do not fill missing layers, flatten these
changes, or infer a guarantee of audible pianissimo from a gain increase.

Match each stereo pair to unit RMS **for analysis only**. Compare the six
chord groups above and a rapid line (60 64 67 72 76 79 84 79 76 72 67 64,
velocity 88, 16 ticks on, 8 off, CC91/93 both 0 or both 127). Difference
RMS against baseline: exact for all three MuseScore clips; −62.02, −62.85,
−62.94 dB for Salamander; −81.92 dB then exact for GeneralUser. Equal
frame counts. For the rapid line, mean first/last 30 ms energy ratio per
125 ms slot, 250 ms post-line mean power relative to the line, and stereo
energy at 8 kHz relative to 1 kHz (non-overlapping 50 ms Hann windows):

| Bank        | attack contrast dB, 0 / 127 | tail dB, 0 / 127 | spectral ratio dB, 0 / 127 | L/R dB at CC10 31 / 95 |
| ----------- | --------------------------: | ---------------: | -------------------------: | ---------------------: |
| MuseScore   |                 3.77 / 2.33 |  −17.02 / −16.15 |            −53.19 / −53.74 |          +3.03 / −2.98 |
| Salamander  |                0.51 / −0.03 |  −14.87 / −15.02 |            −61.35 / −62.60 |          −0.00 / −5.67 |
| GeneralUser |                 2.30 / 1.20 |  −14.99 / −14.37 |            −62.95 / −64.61 |          +8.68 / −6.73 |

Pan probes use three separate C4 strikes. Sends can reduce attack contrast;
these are combined effect returns, not an isolated reverb measurement.
The rapid-line spectral ratios moved by at most 0.05 dB; Salamander's chord
moved −52.16 → −51.41 dB. Neither metric alone establishes clarity. Keep
authored filtering and sends, not a blanket EQ or narrower stereo field.

Also strike all eight keys at velocity 96, bend MSB 88, CC123 at 250 ms,
pedal up at 500 ms. Compare one second to the RMS-matched sum of eight
isolated renders. Every part contributed; residual ≤ −140 dB on all banks
at both send settings. With sends off, held / initial quarter-second energy
was −8.38 / −5.88 / −3.46 dB respectively. Second / first half-second
energy was −20.49 / −18.38 / −13.69 dB. Neither changed by more than
0.002 dB. Linear summation is not proof of perceptual separation.

### Release and host checks

The [offline harness](../../../../scripts/sampler/offline.ts) feeds 196608
frames per case through the installed renderer and sink, first at unity,
then 4.5×. Repeat against a scalar build; substitute the independent bank
path in the test catalog only for the GeneralUser comparison. All six
stereo comparisons were exact, maximum gain error 7.46e−9 or less. No
non-finite or out-of-range samples, gaps, missing frames or in-render WASM
growth. Onsets below use the first absolute sample above 1e−8 at unity.

| Bank        | onset L/R frames |      peak 1× / 4.5× | peak decoded / pinned MiB |
| ----------- | ---------------: | ------------------: | ------------------------: |
| MuseScore   |          79 / 60 | 0.005396 / 0.024282 |             16.75 / 16.75 |
| Salamander  |          58 / 59 | 0.049540 / 0.222932 |               45.5 / 34.5 |
| GeneralUser |          55 / 55 | 0.009339 / 0.042028 |             1.625 / 1.625 |

The peaks did not engage protection. Separate sink tests force linked
limiting, gain ramps and mute. Full scale in the room is 4.5× instead of
3× (+3.52 dB before protection), still 100%; standalone defaults to 1×.
This is a sample ceiling, not a true-peak or perceived loudness guarantee.
Remove the second argument of `setVolume`, `stats().scoreGain` and any
use of the former WASM `score_gain` export. Use `seek(seconds)`,
`onProgress`, `sampleRate`, `durationFrames`, `playedFrames` and
`renderedFrames`. Handle `seeking`, `buffering`, `interrupted` and
superseded commands (`AbortError`). Replace the entire release together.
See [migration](../../../../player/README.md#timing-and-migration).

All 50 tracks retained order, credit text and recommendations (37 piano,
13 general; five without artist). With Firefox 161.0.1 on a private virtual
display, 320 and 1280 CSS px, light and dark (dark with reduced motion):
no horizontal overflow, minimum visible control dimension 28.8 px. Menu
focus contrast 4.56 / 3.40 (dark previously 2.03), timeline focus 4.88 /
3.89, rendered vs played 4.58 / 3.20, elapsed text 11.73 / 8.49. Tab,
Enter, Escape and focus return worked. Volume Home → Right → End → drag
showed 0 → 1 → 100 → 34%. Right advanced a paused seek one second. Drag
preview did not seek until release; pending render showed elapsed / target,
then stayed paused. Resume, next, stop, repeat, sequential advance and
stop at the last entry passed. With scripting disabled (light, both widths)
all 50 entries and the playback note remained readable. A temporary disk
space failure interrupted the first capture; results here are from the
completed rerun, not the partial capture.

### Recheck and listening handoff

Strict type, lint and formatting checks; 96 web tests; 25 renderer and 9
sink tests, plus the separately supplied GeneralUser indexing test. Nix
verified the installed site (13 pages / 103 files), preview, example,
standalone directory equivalence, ten release hashes and source relink.
Run from the project root inside the pinned shell (use the host system for
check attributes). The offline comparison writes per-window channel RMS,
energy and peak to stderr. None of these analyses run during preview.

```sh
set -eu
work=$(mktemp -d)
timeout 180 nix build --no-update-lock-file --option timeout 120 --no-link \
  .#code .#tests .#checks.aarch64-linux.site .#checks.aarch64-linux.preview \
  .#checks.aarch64-linux.example .#checks.aarch64-linux.relink
timeout 120 nix build --no-update-lock-file -o "$work/release" .#player
(cd "$work/release" && timeout 10 sha256sum --check --strict SHA256SUMS)
timeout 30 openspec validate build-reusable-wasm-midi-player --strict
timeout 30 tar -xf "$work/release/source.tar.gz" -C "$work"
(cd "$work" && CARGO_TARGET_DIR="$work/scalar" RUSTFLAGS=-Ctarget-feature=-simd128 \
  timeout 90 cargo build --frozen --workspace --release --target wasm32-unknown-unknown -j 3)
timeout 90 node scripts/sampler/offline.ts "$work/release" \
  "$work/scalar/wasm32-unknown-unknown/release" 2> "$work/levels.jsonl"
```

Browser scenarios used explicit deadlines of at most 65 seconds per run,
not a sustained playback study. Do not run them against physical output.
Actual lock, OS sleep, device changes, the complete catalog, long sessions
and subjective listening were **not** tested. For owner listening restart
`nix run -- 4000`, visit <http://localhost:4000/music/> in Firefox 161+
and start low in playback settings. At a fixed bank and matched level,
compare soft attacks, fast passages, pedal release and stereo image. Try
near and distant seeks while paused. A manual switch of bank restarts the
song. Final listening and acceptance belong to Cuskiy.
