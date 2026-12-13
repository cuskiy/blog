# Independent browser and output checks

This report records the first implementation, not current pause or
queue semantics. See [revised transport](transport.md), [single output
reuse](residency.md) and [R2 verification](r2.md) for the replacements.

2026-12-12, Firefox 161.0.1 headless, localhost:39420/lab/, fresh profile
with mock audio, 48 kHz. Declarations emitted by TypeScript, ES modules
bundled by esbuild with fixed SIMD WASM. The reference output was not served
on this origin. Reported peaks are analyser measurements, not a listening test.

- [First click](playtrial.txt): BiDi pointer action produced isTrusted=true.
  GeneralUser GS 2.0.3 BETA and the 16862-byte three.mid submitted together.
  The bank detached synchronously. Overwriting the caller's MIDI immediately
  after submission did not affect sound. The promise resolved at playing,
  not EOF. Nonzero output, no gaps. Pausing drained to frame 260096;
  resuming advanced to 308224. The context closed.
- [Lifecycle assertions](lifecycle.txt): tested empty, aliased, detached,
  typed-array, oversized MIDI and non-transferable WASM memory; invalid pairs
  preserve running playback. Gain starts at unity; invalid values rejected,
  two players independent. Muted analyser output reached zero while the
  played count advanced. Direct bank replacement, explicit stop before media
  lookup, paused restart at zero, retry under new selection, retained MIDI
  and song-only retry all passed. A 24000-frame note plus tail completed at
  frame 85440, identical on replay, one end per pass. Superseded requests
  rejected with AbortError. Double disposal returned the same promise.
- [Fault injection](fault.txt): intercepted resume to deny once, then allowed
  activation before a delayed fetch. No media request on activation alone.
  Dropped a worker command and accelerated its 30-second timer to 100 ms,
  replayed its stale callback, injected processorerror and worker error, and
  tracked worker termination, node ports, activation/command timers and open
  contexts. No live tracked resources at disposal. Command failures were not
  double reported to the async error callback.
- [Worker stalls](injection.txt): a test-only wrapper stopped the actual
  dedicated worker for 120 ms and 680 ms. The short delay left 13312 frames
  at minimum and no gaps. The longer produced one contiguous gap of 13312
  frames. Recovery advanced from 120320 to 168448 without adding a gap.
- [Deterministic sink](sinktest.txt): evaluated the built processor against
  its WASM sink with fake browser ports and controlled quanta. Ignored stale
  generations. A 33-frame song started and ended without a false underrun.
  An injected 37+71 and a separate 13 missing frames counted as two gaps,
  121 missing, followed by a 47-frame partial tail. Only valid data advanced
  the cursor (3119 frames). Unity, half on both channels, 240-frame ramp,
  mute, restoration and intentional pause passed. All 40 credits returned
  after filling the pool; a 41st outstanding block failed. Production depth
  at 48 kHz is 19 blocks (405.3 ms); one transfer contains both stereo planes.

- [Host list replacement](catalog.txt): on /lab/, the example host appended
  GeneralUser to the two-bank choices, then replaced the whole list with
  GeneralUser alone. All four plays had nonzero peaks and zero observed
  gaps. SHA-256 matched for MIDI and all five runtime files before and after.
  Empty CacheStorage, localStorage and service worker registrations. The
  initial isolation assertion caught Firefox's default /favicon.ico request;
  declaring a page-local empty icon removed it. The successful run lists
  every observed resource path under /lab/. See [embedding guide](../../../../player/README.md).

## Superseding a pause in flight

Rapid control tests exposed a missing credit: on resume 10 ms into a
pause, the partially consumed block could not be recycled before playback
but priming required all of its frames. The promise was still pending
after 1600 ms. Count the consumed prefix **only** toward priming capacity,
never as queued audio. At EOF the current node may still acknowledge its
terminal output if pause raced the last frame; a released node cannot.
[Firefox rerun](rapid-pinned.txt): delays 10, 32, 75, 120, 215, 0, 2 ms,
all resumed and advanced; a pause superseding resume aborted the resume
and settled paused. Repeated [lifecycle](lifecycle-pinned.txt),
[faults](fault-pinned.txt), [deterministic sink](sinktest-pinned.txt),
[stall injection](injection-pinned.txt) and [catalog](catalog-pinned.txt)
on the [vendored build](runtime-pinned.txt). No failures. The 680 ms stall
here produced 13824 missing frames in one episode; 120 ms produced none.
This is a deliberate stall, separate from any matrix failures.
