# Cache, prediction and transport measurements (6.3)

## Revised candidate (R2, 2026-12-13)

[Preflight](r2.md), [raw observations](r2-cpu.txt) and [one-second
samples](r2-cpu-samples.txt). Same machine and mock setup as below.
Production 512 MiB, two-second prediction, 1024 frames, prime at 19
blocks and replenish up to 76 at this rate. Used the standard Worker
URL, one new document per measurement. An independent host background
trial ran concurrently. Included browser-tree startup for each player,
not network transfer. Checked CPU against the actual 100 Hz tick
deltas and wall time; no within-trial tick reversals.

| Track / bank     | Start / first ms | CPU % | Content KiB | WASM pages | Decoded / pinned MiB | Minimum frames | Render / predict max ms |
| ---------------- | ---------------: | ----: | ----------: | ---------: | -------------------: | -------------: | ----------------------: |
| three / full     |       151 / 3429 |  17.1 |      453504 |       9924 |        58.75 / 24.75 |          67072 |                  6 / 15 |
| three / grand    |       120 / 3394 |  14.3 |      546064 |      10279 |       254.75 / 55.25 |          75264 |                  8 / 13 |
| faded-bk / full  |        224 / 291 |  41.6 |      445520 |       9983 |       79.75 / 65.125 |          30720 |                 61 / 18 |
| faded-bk / grand |        407 / 482 |  39.1 |      693712 |      10336 |            512 / 357 |          19968 |                 78 / 12 |

No missing frames, starvation or playback errors in these four visible
windows. The written rest still explains the delay to signal on three.
Relative to the earlier 512 MiB two-second trials, sampled peak content
RSS fell on all three comparable cases. CPU rose from 14.8 to 17.1% and
9.7 to 14.3% on three, and fell from 48.3 to 39.1% on dense piano.
The latter started 88 ms later, pinned the same 357 MiB and performed
eight synchronous decodes. Free memory reached 197504 KiB; there were
5501 browser-tree major faults in that trial. Load and paging differed,
so these observations do not isolate the cost of a code change. For
sample identity and unpaced comparison see [PCM](pcm.md). For memory
across selections see [output reuse](residency.md).

## Original candidate (superseded transport)

2026-12-12. Apple M2, four Blizzard and four Avalanche cores, Linux
aarch64, 7484 MiB usable memory, 16 GiB swap. Firefox 161.0.1, isolated
headless profile with mock cubeb, 48000 Hz stereo. The matrix in another
browser was active. Results characterize this machine under load, not
an isolated benchmark or a guarantee about hardware latency.

## Procedure

Start a new standalone document and player per case; load the input
buffers before the trusted activation gesture. Time from play(pair) to
its resolution and to the first positive analyser sample above 1e-5
(polled about every 65 ms). Neither number includes network time. Read
stats while playing, then dispose at 60 s on three or 65 s on faded-bk.
The former has a 3250 ms written rest. The latter stresses sustained
piano layers. Use [the same production runtime](runtime-pinned.txt);
for comparison change only the worker argument 512 to 256 or the
prediction factor 2 to 1 or 4. [Raw observations](resources.txt):
quarter = 256 MiB, render = production; short and long = alternate
lookahead. Full = MuseScore General, grand = Salamander, test = three.

Sample the browser process tree once a second. Peak content = maximum
RSS of any isolated content process in that tree, not a JS heap reading.
Peak tree sums RSS and can double count shared pages. CPU is tree user
plus system ticks divided by 100 ticks/s and elapsed seconds, times 100;
100% is one core. [Recalculated from the original counters](sampling.txt)
after finding a factor-of-ten display error. Cross-checked extrema and
the timebase against the raw samples. Tick totals never decreased within
a run; process turnover can still bias this estimate. Substantial
paging occurred; CPU and latency differences between individual runs
do not establish a causal effect of cache size.

## Observations

| Track / bank     | MiB | Ahead s | Start / first ms | CPU % | Content KiB | WASM pages | Decoded / pinned MiB | Minimum frames | Render / predict max ms |
| ---------------- | --: | ------: | ---------------: | ----: | ----------: | ---------: | -------------------: | -------------: | ----------------------: |
| three / full     | 256 |       2 |       129 / 3399 |   9.3 |      535776 |       5826 |        56.25 / 24.75 |          17408 |                  9 / 17 |
| three / full     | 512 |       2 |       143 / 3416 |  14.8 |      799952 |       9923 |        56.25 / 24.75 |          16896 |                 11 / 17 |
| three / grand    | 256 |       2 |       114 / 3398 |  11.0 |      588272 |       6181 |      227.125 / 55.25 |          17408 |                  9 / 19 |
| three / grand    | 512 |       2 |       491 / 3760 |   9.7 |      858288 |      10278 |      204.875 / 55.25 |          17408 |                  10 / 9 |
| faded-bk / grand | 256 |       2 |        743 / 743 |  31.3 |      576832 |       6240 |            256 / 241 |          13824 |                163 / 27 |
| faded-bk / grand | 512 |       2 |        319 / 385 |  48.3 |      852048 |      10335 |            512 / 357 |          17408 |                 75 / 13 |
| faded-bk / grand | 512 |       1 |        256 / 322 |  44.1 |      841104 |      10335 |            512 / 357 |          16384 |                 78 / 13 |
| faded-bk / grand | 512 |       4 |        255 / 321 |  47.1 |      840944 |      10335 |            512 / 357 |          10752 |                169 / 13 |

- Reject 256 MiB. At 45.787 s the dense piano trial explicitly stopped
  with decoded sample budget exhausted. This reproduced the [native
  failure](rendering.md). No dropping voices to claim success. With 512
  MiB the same passage pinned 357 MiB. All seven other trials completed
  the specified observation windows. All eight reported zero underruns.
- Keep 2 s. One and two seconds each incurred six synchronous misses;
  the two-second run retained one extra block at its low-water mark.
  Four seconds incurred 26 misses and 11 discarded predictions, with
  a minimum of 224 ms instead of 363 ms. No extrapolation to arbitrary
  songs or devices. Render includes mandatory decoding; prediction time
  covers one optional step of up to 32 packets.
- Keep 1024-frame blocks and 19 stereo credits at 48 kHz. Capacity 19456
  frames (405.33 ms); the transferred Float32 pool is 155648 bytes.
  Returned credits and in-flight messages draw on that same capacity.
  [Injected stalls](injection-pinned.txt) exercise delays shorter and
  longer than the buffer. These are separate from unforced starvation
  in the [first matrix trial](matrix-first.txt); that trial did not pass.
- A WASM page is 65536 bytes. Budget is decoded PCM, not the module or
  RSS. Pages include compressed input, metadata, synth, score and
  scratch. The [WASM entry](../../../../player/render/src/wasm.rs)
  captures memory.size after song preparation and rejects any change
  on each render or prediction. Different prepared songs need not have
  the same initial count. No growth error in these trials. First-minute
  residency is far below either complete [decoded image](inputs.md).

## Decode-only timing cross-check

[Firefox Worker without a device deadline](decode-time.txt): stream
the production renderer, submit each bank to bank(48000, 512), then
render 2813 blocks of three. Drain predict(96000) after each block,
timing each call returning more work and each nonempty batch with
performance.now() (millisecond precision). Stats showed zero decoded
bytes after indexing, the first decode at cursor 60416 for the first
attack at 156000, no synchronous misses, and unchanged WASM page counts.
MuseScore: bank setup 48 ms, 468 slices, 407 ms total, p99 2 ms,
maximum 3 ms. Piano: setup 75 ms, 1854 slices, 1256 ms total, p99 and
maximum 2 ms. Uninterrupted batches reached 63 and 102 ms respectively.
The measured call includes prediction bookkeeping, not just Vorbis.
The real transport yields after each slice; its wall times above also
include scheduling interruptions. These unpaced measurements are not
real-time pass results.
