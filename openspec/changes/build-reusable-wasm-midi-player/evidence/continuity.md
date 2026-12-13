# Continuity investigation (6.4)

The trials below concern the original candidate. See [rejections and
diagnosis](diagnosis.md), [transport](transport.md), [R2 browser
preflight](r2.md) and [extended output and replacement investigation](residency.md).
The shorter original replacement observations did not rule out the
growth found later. Only a separate complete matrix can qualify a release.

## Unforced failure

[First concurrent run](matrix-first.txt), two visible Firefox windows
starting the same dense file, one bank each. Piano completed normally.
MuseScore faded-bk reached exactly 10774656 frames with the expected
signal but **failed**: 11 underruns, 13824 missing frames (288 ms),
minimum zero. This was not an injection. It cannot be excused by the
successful end event. The original observation includes aggregate
counters only, not a timestamp for each individual empty queue.

The window from 18:55:34 to 18:59:21 UTC on 2026-12-12 overlapped
candidate site builds, TypeScript and lint work (including simultaneous
build and type checks around 18:57:08–17). No synchronized CPU or
paging trace for that interval exists. The longest single render was
73 ms; prediction at most 16 ms. Neither one explains exhaustion of
405 ms of primed audio on its own. Scheduler delay, back-to-back late
blocks and memory contention are possibilities, not established causes.
Do not infer cause from process-level CPU alone.
The separate [deliberate stall](injection-pinned.txt) had one gap, not
eleven, despite the same total missing-frame count.

## Repeat protocol

Keep the original failure and require three additional paired runs with
fresh documents, both banks and the original dense score starting in
parallel. Record failed attempts, not just the last run. Use the pinned
runtime and controls. Observe the main-thread snapshots independently
of the audio path, sampling changes to the reported valid frame count,
gaps, missing frames and minimum queue. Correlate wall-clock intervals
with system swap counters and per-worker scheduling data if gaps recur.
Do not change the queue or the audio path based on one aggregate number.
Also require every other browser pairing to finish without an unforced
gap; an offline render cannot replace a real-time failure. Test both
sides of the failed pair again under concurrent playback. Do not select
the best of the three attempts or count reused rows as independent runs.

## Three paired repeats

[All six rows](paired.txt), [scheduler and meter summaries](summary-dense.txt).
Same two-window harness and byte-identical media and executable files.
Each repeat created fresh players in a separate Firefox instance while
the original matrix continued in two other windows. Added a 150 ms
observer of public stats, retaining snapshots on changes to the frame
or gap count. The browser reported 446–448 such points per song.
No injected delays, no accelerated time and no change to the player.

| Bank      | Starting ms      | Elapsed ms               | Minimum queued frames | Max render ms | Max prediction ms |
| --------- | ---------------- | ------------------------ | --------------------- | ------------- | ----------------- |
| MuseScore | 590 / 293 / 304  | 225084 / 224761 / 224785 | 17408 / 17408 / 16896 | 59 / 55 / 58  | 14 / 14 / 15      |
| Piano     | 1300 / 475 / 408 | 224840 / 224015 / 223949 | 16384 / 17408 / 16384 | 81 / 87 / 76  | 12 / 14 / 17      |

Each trial acknowledged playback within four seconds of the other
window. All six ended naturally once, with zero gaps, zero missing frames,
zero errors and the same signal peaks and total frames per bank as the
original attempt. The [unpaced](pcm.md) admission counts, frame totals
and peak pins matched every repeat. The smallest queue held 341 ms.

Sampled Linux schedstat for DOM Workers and pressure counters every
250 ms. Each worker summary includes run and runnable-wait milliseconds,
major faults, and the samples with greatest wait and most faults, as
[epoch ms, interval ms, run ms, wait ms, faults]. Meter changes are
[epoch ms, frames, gaps, missing, minimum, max render ms, max prediction ms].
System swap counters are pages, not bytes. The first repeat had 10534
pages swapped out system-wide and up to 193 major faults on one worker;
the next two had no swap-out or measured worker major faults. The largest
observed runnable-wait delta was 41.1 ms within a 250 ms sample, not
a measurement of the longest contiguous stall. None reproduced the
original failure, even with four active players. Paging alone is not
a demonstrated cause. Do not tune or dismiss the original event based
on this. Require a separate complete real-time matrix without replacing
any rows of the original.

## Independent observations

- [Unpaced Firefox worker](dense-unpaced.txt): on MuseScore, 256 MiB,
  same production WASM, draining the two-second horizon on every block.
  Across the complete faded-bk, render calls took 20.2 s in aggregate
  with 4 ms p99, 55 ms maximum and no page change. The arrays are
  summed render times per 47 blocks. This excludes browser scheduling
  between worker turns and is not proof of queue continuity.
- [Full host replay](replay-meters.txt): the same MuseScore output
  ended at 10774656 frames. Minimum 14336, zero gaps. With 447 sink
  and 440 worker reports, longest observed spacing 542 / 543 ms
  respectively (nominal cadence about 500 ms).
- [Two fresh visible documents](dense-visible.txt): same standalone
  matrix page, one extra player concurrent with ongoing matrix work.
  Each started from an empty player with a trusted activation. MuseScore
  reached the same frame count, analyser peak, six misses and 17339 hits
  both times. Elapsed 225.020 and 224.835 s. Minima 17408 and 16896
  frames; 0 gaps, 0 missing frames. Browser-tree CPU 53.4 and 49.1% of
  one core, sampled peak content RSS 786640 and 786400 KiB.
- [Background and return](background.txt): on site B, play faded-bk
  continuously, open a foreground tab after 36 s of played audio,
  return after 195 s and observe the natural end. MuseScore 224.889 s
  playing, 159.000 s hidden; piano 223.552 s playing, 158.834 s hidden.
  Both had 317 hidden readings spanning 7604224 frames. The context
  stayed running at every observation through end, no suspension or
  additional gesture. Final frames 10774656 and 10730368, minimum
  11776 and 17408, zero gaps or missing frames. A real profile storage
  failure during the switch produced the visible warning, not silence
  or fallback. This trial is not evidence of a successful offline save.

## Replacement and release

A fresh on-disk profile avoided the previous temporary volume's storage
warning. On site B, alternate banks while playing faded-bk, wait for
nonzero signal and at least 48000 played frames per selection, then
switch another 12 times at repeating intervals of 45, 110 and 250 ms.
After the last start dispatch pagehide and verify cleanup in the same
document. No forced GC.

- [First trial](switch-retained.txt): 16 settled selections plus 12 rapid
  ones, all live counts returned to zero. The observer retained every
  AudioContext to inspect its state; content RSS rose across the run.
  That fixture alone cannot distinguish retained closed JS wrappers
  from an accumulating bank allocation.
- [Repeat with WeakRef](switch-weak.txt): 64 settled selections in
  100.589 s plus 12 rapid changes. Same content process throughout. One
  connected output, one open context and one live worker per settled
  playback. No simultaneous workers in this trial. Zero observed
  underruns. WASM reported exactly 654049280 bytes for each MuseScore
  selection and 677314560 for each piano selection. Up to 27 wrappers
  remained reachable before collection, falling back to one repeatedly,
  including after the rapid changes. This is not a count of open devices.
- Content RSS plus swap rose during warmup, then varied between
  866656–889968 KiB (MuseScore) and 947248–971120 KiB (piano) during the
  last 32 settled starts. The last eight stayed below the earlier
  high-water values. After pagehide all 76 contexts had closed and no
  worker or output remained connected. The test still held the last
  analyser. Content RSS plus swap fell to 239088 KiB after one second,
  then 230416 KiB after ten seconds (incremental waits 1, 3 and 6 s).
  No accumulating live sessions or bank-sized allocations in this run;
  this does not mean the browser returns every byte to the OS immediately.
