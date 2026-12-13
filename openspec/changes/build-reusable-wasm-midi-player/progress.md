# Progress

[Section 11](tasks.md#11-complete-render-before-playback-source-and-fixtures-only) implemented; static checks and builds passed. This supersedes the real-time output and queue measurements below. The worker renders through the last release before native Web Audio scheduling. Only the current performance is kept, up to 256 MiB of stereo PCM, separate from the bank and WASM heap. Replacement cancels old work. Seeking and replay reuse buffers; pause freezes the audio clock. Manual gain now scales the protected 9× render. The worklet, sink module and delivery counters are gone.

Both hosts show preparation progress and the size limit. Added transport and peak protection cases. `nix build .#code .#site .#player .#example` passed on aarch64-linux after formatting and an optional-chain lint fix. No tests or listening this round. Next, when authorized: run fixtures and release relink, then confirm browser timing at seams, cancellation, pause through the tail, memory and startup cost. Physical output and the reported crackle remain unverified.

## Earlier implementation notes

[Section 10](tasks.md#10-playback-under-load-and-mix-clarity-source-and-fixtures-only) implemented, not verified. Intermittent crackle at modest levels under load or in background tabs has not been reproduced. The output tapers the last 2 ms before an unknown end and recovers on refill without changing the media clock or counters. The worklet reuses its transfer list and reads the queue once per callback. Caching rate bands and bypassing unused modulation and idle returns are intended to offset new work: double-precision voice sums and Lanczos chorus taps. Shorter room decay and half-width returns leave direct panning alone. No gain, buffer or bank changes.

Added split/refill/drain, late controller, cancellation, fractional-delay and stereo-tail fixtures. No checks, builds, measurements or listening this round. When authorized, run strict checks and fixtures first, then compare CPU and callback timing on the same generated dry and wet passages. Correlate audible dropouts with missing frames and device deadlines separately; an output callback that misses its deadline can glitch with a full queue.

[Section 9](tasks.md#9-midi-articulation-and-tuning-source-and-fixtures-only) implemented, not verified. Replaced the MIDI for track 51 in place; no root copy remains. Note Off now pairs FIFO across layers, silent strikes and pedals. Key pressure is local to its key. CC121 preserves mix, sound, effects and tuning; RPN 0–2 control bend sensitivity and channel pitch. Added four oscillator regression cases in `player/render/src/fixtures.rs`. No checks, tests, builds or listening were run for this follow-up. Next, when authorized, run the strict Rust checks and renderer tests before listening.

2026-12-13 — [Section 8](tasks.md#8-interactive-transport-and-fidelity) complete. [Controlled baseline, bank comparison and final report](evidence/transport.md#after-c67a6d9504). Player directory `c67a6d9504` replaces `d1b342d790`. Keep MuseScore and Salamander. Section 7 and older listening instructions are historical.

Strict checks, tests, Nix install comparisons and source relink passed. Generated fixtures: both banks 0 gaps / 0 missing frames in the isolated Firefox load case (piano previously lost 5888 frames); three banks sample-exact on seek. The piano paid 577 ms more startup and 7.9% more warm CPU. Retested cancellation, seek during starvation, offline retry and keyboard focus. No physical device, real performance, sustained catalog run, lock screen, OS sleep, commit or deployment.

Follow-up after the verified 4.5× build: the room now requests 9× at 100%. Automatic comes first. The compact timeline sits under the buttons; keyboard focus marks the slider reading. Track 51 is Laur’s “PRAGMATISM -RESURRECTION-” (Salamander).

Local ARM64 Linux `nix flake check`, `nix build .#site` and actionlint passed. The Pages archive matched all 104 installed files, including 51 MIDI files with verified offline digests. Both SVGs moved unchanged; the avatar URL is stable. No hosted run or deployment. The revised gain and slider presentation have not been rechecked in a browser or by listening.

Follow-up after these checks: Automatic is now the default when no valid preference exists. A single bank still requires its own ID as the default. Updated the render and catalog tests. Background service worker setup no longer posts warnings on entry; playback and bank storage errors remain visible. No checks, build or browser retest for these changes.

For listening, restart `nix run -- 4000`, open <http://localhost:4000/music/> and start low in playback settings. Final acceptance belongs to Cuskiy.
