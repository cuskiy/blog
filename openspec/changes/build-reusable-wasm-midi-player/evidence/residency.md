# Output lifetime and replacement (5A.5)

## Why R1 was not frozen for the matrix

[64 settled bank changes](switches-revised.txt) plus 12 rapid changes
on Firefox 161.0.1 had only one active output, one worker and one open
context at a time. All closed on pagehide. But RSS plus swap still rose.
Extended to [192 plus 12](switches-extended.txt) in a fresh profile.
In the same content process, sampled anonymous PSS plus SwapPss rose from
352413 to 774992 KiB on MuseScore and from 452349 to 872096 KiB on piano.
After closing all 204 contexts, even with only the last analyser's wrapper
observed, 443576 KiB remained at ten seconds. This failed the memory
gate despite no starvation and no extra live device. A fixed bank cache
and bounded instantaneous session count are insufficient evidence.

## Isolation

Temporary profiles, same Firefox mock setup as [the matrix](method.md).
One foreground document per trial. Record weak references, anonymous PSS
plus proportional swap in KiB from the largest content process, and count
VMAs of at least 1000000 KiB as a proxy for large reservations (not
resident bytes). No forced collection. Every eight iterations sample
after the step, then again 0.5, 5 and 10 seconds after teardown. The
final three negative k values give the incremental waits in ms.
A weak wrapper is not proof of a live device. Large mapping counts do
not identify a browser allocator or prove a browser bug.

| R1 trial                                                | Steps | KiB at step 8 → last step → 10 s after | Large mappings at last step → after |
| ------------------------------------------------------- | ----: | -------------------------------------: | ----------------------------------: |
| [New context, resume and close](r1-churn-bare.txt)      |   192 |                  17952 → 19324 → 19324 |                               1 → 1 |
| [Also load worklet](r1-churn-module.txt)                |   192 |                22222 → 104028 → 104044 |                               1 → 1 |
| [Also create and connect node](r1-churn-node.txt)       |   192 |                28755 → 269517 → 269581 |                           193 → 193 |
| [Also transfer a full pool](r1-churn-credit.txt)        |   192 |                35596 → 404988 → 404444 |                           193 → 193 |
| [Same pool test, one context](r1-churn-reusecredit.txt) |   192 |                32588 → 300828 → 299244 |                           193 → 193 |
| [Bank only, no song](r1-churn-bank.txt)                 |   128 |                27902 → 108327 → 104247 |                               1 → 1 |
| [New player per song](r1-churn-play.txt)                |   128 |                51148 → 312796 → 290171 |                           129 → 129 |
| [Same player, reload bank](r1-churn-reload.txt)         |   128 |                42620 → 215561 → 214260 |                           129 → 129 |
| [Same bank and player, change song](r1-churn-song.txt)  |   192 |               360893 → 641709 → 360685 |                           194 → 193 |

The first five trials omit the renderer entirely. They use a 60 ms
active interval, disconnect and close the port. The last four use the
public API, MuseScore, faded-bk where applicable, and a 100 ms interval
after readiness (120 ms for same-bank changes). Bank reload clears
after each step; song replacement keeps the active bank until teardown.
The actual-play controls reproduce the large mapping increase even when
the old JS wrappers have disappeared. The output lifetime is sufficient
to explain a material part of the growth. Do not attribute an exact
number of bytes to GC, the driver or the scheduler.

## Change and counterchecks

[Design §5](../design.md): use one reusable output, never one global
player. No change in sample format, lookahead, credit count or gain.
Each song gets a new port. A stop disconnects before asynchronous work;
resuming waits for a tagged reset acknowledgment before reconnecting.
A damaged processor is not reused. The blog explicitly forgets retained
MIDI and intent in the player and supplies its latest selection instead.
The default API still retains the current MIDI and play intent.

- Preliminary reuse build, same sink and renderer, before final error
  classification changes: [192 songs](r2song.txt) stayed at three
  large mappings, dropping to two on disposal. [128 reloads](r2reload.txt)
  stayed at two, one output and one context. These are not zero-residue
  claims. [640 song changes](r2long.txt), sampled every eight at 100 ms,
  held one context, one node, one worker and three large mappings. In
  five successive groups of 128 songs, peaks were 425308, 494892,
  453449, 506802 and 497893 KiB and endpoints 425308, 494892, 453449,
  413855 and 395333 KiB; 111067 KiB after disposal. Transient memory
  is still substantial, but falls again without forced collection.
- [R2 manifest](r2-manifest.txt), [reset test](r2-sink.txt) and
  [trusted browser controls](r2-lifecycle.txt). Rebound after an
  unfinished block and after natural EOF; no previous sample, partial
  credit, stale end, counter or gain ramp leaked. [Additional races](r2-reuse.txt):
  late ends from another bank and another song were ignored, forced
  connection failure reported output and the next submission recreated
  the processor. [Fault handling](r2-fault.txt) and
  [rapid transport](r2-rapid.txt) passed.
- Closing a player remains terminal. Hosts should not create and destroy
  players per song. A browser can retain closed worklet allocations beyond
  application teardown; the fix prevents allocating new ones on every
  ordinary change instead of depending on prompt collection.

## Frozen R2 host regression

[Same 192 + 12 bank protocol](r2-switches.txt). Browser 161.0.1, content
PID 229892, disk-backed profile. Alternated both cached banks and waited
for the correct preference, active playback, nonzero samples and at least
48000 valid frames on each settled selection (320243 ms combined). One
context and **one distinct worklet across all 204 selections**, one
connected output and at most one live Worker. The observer counted
connections independently of distinct nodes and attached its meter
listener once per node. Zero reported gaps. Renderer WASM bytes stayed
at 654245888 / 677380096 respectively. In successive groups of 32
settled selections, anonymous PSS plus SwapPss (KiB) ranged as follows:

| Selections |     MuseScore |    Salamander |
| ---------- | ------------: | ------------: |
| 1–32       | 351426–403902 | 451842–501102 |
| 33–64      | 398036–446003 | 491876–543891 |
| 65–96      | 403232–480467 | 498496–577139 |
| 97–128     | 395997–445888 | 491038–543744 |
| 129–160    | 397837–440557 | 493885–538589 |
| 161–192    | 432125–491686 | 526221–589718 |

The last MuseScore and piano readings were 449789 and 547901 KiB,
both below their respective highs from selections 65–96. After rapid
changes the combined reading was 562464 KiB. Pagehide closed the one
context, disconnected the output and left zero workers. Combined memory
fell to 147985 KiB after one second and 141135 KiB after ten, versus
443576 KiB in R1. This is a bounded working set in the observed trials,
not a promise of constant RSS or a bound on arbitrary Firefox memory use.
