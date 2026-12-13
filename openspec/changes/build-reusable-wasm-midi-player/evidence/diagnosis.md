# Why the first candidate cannot ship

Firefox 161.0.1, headless mock cubeb, 48 kHz stereo, Linux aarch64,
Apple M2 (four efficiency and four performance cores), 7484 MiB RAM,
16 KiB system pages. Original [runtime](runtime-pinned.txt) and
[media](media). All numbers below describe the rejected candidate
unless marked experimental.

## Real-time history, not injections

Re-ran `node matrix-verify.mjs matrix/pairs.jsonl` and
`node matrix-verify.mjs confirm/pairs.jsonl` in the private harness.
The [first](historical-matrix.txt) and [independent](historical-confirm.txt)
complete sets both failed the final zero-starvation assertion. The first
driver itself exited 0 because it records, rather than aborting on, a bad
row. Each had 98 distinct natural ends, no player errors, exact [unpaced
frames and admissions](pcm.md), and 498725568 / 487948416 valid frames
by bank. Starvation stretched the timeline; it did not advance over
unplayed music. All three failures were visible MuseScore playback.

| Trial and track          | Approx. UTC on Dec 12 | Episodes | Missing frames (ms) | Longest render / prediction ms | Synchronous misses |
| ------------------------ | --------------------- | -------: | ------------------: | -----------------------------: | -----------------: |
| First, faded-bk          | 18:55:35–18:59:21     |       11 |         13824 (288) |                        73 / 16 |                  6 |
| Repeat, experience       | 20:16:07–20:21:21     |        1 |         512 (10.67) |                        64 / 17 |                  0 |
| Repeat, silent-afternoon | 21:25:39–21:28:11     |        1 |        1024 (21.33) |                         96 / 4 |                  0 |

Estimated UTC from the final write time and relative events in the
last finishing lane. The first trial also came within 512 frames of
exhaustion on thesoundofsilence. The piano minimum was 14336 frames
in both runs even though its longest render took 205 / 196 ms.
These are per-song maxima, including priming; none identifies a specific
late packet. Synchronous misses are not necessary for this failure.
The first run's [other load](continuity.md) was not constant. During the
two repeat failures, one-second system samples recorded minima of
956672 and 355856 KiB available memory, with 915/14367 and 7711/3610
pages swapped in/out respectively. They do not identify which process
faulted or when the queue ran dry.

## Isolating delivery from synthesis

The sink needs 1024 frames every 21.33 ms on average. It hands a credit
back only when a whole block has played. At the first refill the 19-block
pool has at most 18432 playable frames left (384 ms). A sequence of
slightly late blocks can exceed this allowance without any one render
taking hundreds of milliseconds. The old player reports only individual
maxima. This is a budget for cumulative delay, not a per-call deadline.

**Controlled injection**, not a fourth unforced failure. In pace/ run
`node observe.mjs base-p <browser-pid>` and `node trace-analysis.mjs base-p
silent-afternoon faded-bk experience`. Use a separate profile on cores
4–7, the original WASM, and instrument the JS boundary. Limit the start
of the next render to no earlier than 32 ms after the previous start
for 64 intervals following block 240. No changes to samples or sink
timing. Compare at 11 s; do not count these as full plays.

[Before](paced-before.txt): the 64 intervals supplying 1365 ms of music
took 2075, 2081 and 2073 ms. The first empty refills occurred at zero-based
indices 275, 275 and 274; 28/29/28 episodes, 15360/15872/15360 missing
frames. No sync miss or prediction in the depleted windows; maximum
single render within those windows 5/3/5 ms. All recovered to 18432
queued frames before a refill. This reproduces the failure mechanism
on all three scores, **not** the unknown scheduling history of the two
original profiles. Preserve and report real starvation beyond the bound.

The trace harness samples per-block render start, duration, remaining
credit, preceding prediction time and cumulative cache misses. At the
sink it records AudioContext frame, valid cursor, pre-push depth and
missing frames. It asserts that each block's offset equals cursor plus
depth, and after priming that context frames equal cursor plus missing
frames plus a fixed offset. Epoch times use rounded Worker clocks;
100 ms scheduler samples bound rather than locate individual stalls.
schedStat values per DOM Worker are run ms, runnable wait ms, major
faults and sampled CPU indices. available is KiB, swap counts are
system pages, pressureUs is full memory pressure. renderDebt is the
maximum accumulated positive render-time excess over the nominal
block cadence, excluding time waiting between calls. It is not a
measure of total queue depletion.

**Unforced control** in trace1/: same commands with base-e instead
of base-p, no throttle, all three complete songs in sequence on the
efficiency cluster (CPUs 0–3). Other probes on cores 4–7 overlapped.
[Per-song summaries](trace-base-e.txt). In the same order: zero
underruns, minima 16896 / 16896 / 15360 frames; 82097 / 97771 / 90558 ms
of render calls and 1076 / 1153 / 974 ms of prediction. Sampled runnable
wait totaled 754 / 2153 / 2839 ms, with 128 / 1069 / 1442 major faults
on the DOM Worker. The worst render-only deficit was 46 ms. Neither
a slow core alone nor major faults alone consistently reproduce the
original incident. Do not claim a particular OS cause.

## A competing latency requirement

[Ten pauses](pause-before.txt), five per bank, with faded-bk on cores
4–7. In control/ run `node latency.mjs`. After each 650 ms of playback
measure command-to-acknowledgement, then check the context clock after
120 ms of pause. Acknowledgement took 384–405 ms, the clock advanced
395–405 ms and resume took 51–104 ms. The old sink drained the entire
queue before confirming pause. Simply increasing its depth makes this
worse. The blog also awaited pause when switching tracks. Once the
producer had sent EOF its pause command sent another EOF instead.
[Confirmed at the end](tail-before.txt) using control/tail-pause.mjs:
the GeneralUser one-note fixture lasted 85440 frames. On replay, a pause
requested 240 ms before expected completion returned 231 ms later with
state ended instead of paused. Retain queued data and handle controls
independently of refill and EOF.

## Memory and synthesis experiment

[Cold process comparison](page-comparison.txt): Node 24.22.2, CPU 6,
separate processes in base / experiment / experiment / base order,
`node pcm-cost.mjs <mode> <bank> experience 2400`. Reserve 8192 fixed
64 KiB page capacities but initialize only the valid samples on demand.
Read the four Hermite taps from one page when possible, falling back to
individual taps at a boundary. Same coefficient table, operation order
and float precision. Indexed RSS fell from 667008–667584 to
323440–323536 KiB and from 689328–691216 to 347184–347680 KiB.
The first 51.2 s per bank had identical SHA-256 hashes; render time
fell from 6613–6727 to 6135–6137 ms and 2521–2526 to 2346–2352 ms.
WASM reservations increased by one 64 KiB page; neither grew during
playback. This is an A/B of the combination, not attribution of the
timing wins to one instruction or evidence that paging caused a gap.
