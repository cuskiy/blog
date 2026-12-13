# Tasks

Implementation authorized for this change. Follow the [design](design.md) and the [player](specs/web-midi-playback/spec.md), [rendering](specs/soundfont-rendering/spec.md) and [host](specs/music-room/spec.md) contracts. Obtain separate authorization for implementation, dependency and lock changes, checks, builds and browser runs. Stop at a failed gate rather than shipping a fallback or weakening the fixtures.

## 1. Baseline and feasibility

- [x] 1.1 Record the current revision and working-tree inputs, normalized published tree, MIDI hashes, titles, order and both bank digests. Verify the inventory contains 49 tracks and preserve a separate reference build for comparison.
- [x] 1.2 Capture a Firefox 161 reference run on the same machine and output rate planned for the candidate. Document start latency, CPU, memory, audible interruptions and measurement limitations for both banks, including `three.mid`; report baseline failures instead of assuming the current checkout passes.
- [x] 1.3 Pin the stable Rust browser target and proposed crate versions in an isolated build. Document the resolved features and patch policy. Verify a locked clean build and inspect the dependency tree and WASM imports for native audio code, OS services and thread dependencies.
- [x] 1.4 Prototype a minimal worker renderer and fixed-memory worklet sink. In Firefox 161 verify streaming compilation, sink instantiation, stereo output, actual block lengths and teardown on a secure static page without isolation headers.
- [x] 1.5 Inventory linked licenses, planned modifications and redistribution obligations. Verify every proposed component has a source, license and distribution strategy before extending the adapted synth.

## 2. MIDI and SF3 input

- [x] 2.1 Integrate bounded nonparallel midly parsing. Exercise all 49 untouched scores plus malformed, truncated and over-limit fixtures. Document supported timing and event forms and resolve any rejected original before proceeding.
- [x] 2.2 Build the Rust frame timeline with stable simultaneous-event order, fractional tick carry and tempo changes. Assert expected frame positions for long sequences and events either side of 64-frame boundaries at 44.1 and 48 kHz.
- [x] 2.3 Index SF3 metadata and compressed sample spans without eager sample import. Verify both shipped banks and an independently licensed third-party bank load metadata before any PCM is requested. Reject invalid ranges, missing presets and corrupt headers with bank errors.
- [x] 2.4 Decode individual streams with Lewton into bounded f32 storage. Compare reference lengths, loop points, granule trimming, channel assignment and amplitudes; reject truncated or oversized output and document measured temporary allocation.
- [x] 2.5 Implement one preset and zone selector for dispatch and lookahead. Test program changes, resets, absent kits, a nonzero-only bank and all-piano percussion. Verify no sound or lookup can come from another bank.

## 3. Adapt synthesis and bound residency

- [x] 3.1 Isolate and document the OxiSynth changes. Replace permanent sample ownership with handles and adapt normalization, interpolation boundaries and sends. Verify all 16 velocity layers, 48 kHz stereo pairs, transposition, loops and four-point Hermite against known fixtures.
- [x] 3.2 Dispatch at event boundaries and preserve effect state between blocks. Assert timing, sustain, release, bend, channel and key pressure, expression, pan, filter, envelope, chorus and reverb behavior in rendered fixtures, including end tails and resets.
- [x] 3.3 Reserve heap regions, scratch, voices and cache slots before rendering. Inject partial admission failures and prove rollback, pin counts, protection of active and releasing voices, explicit capacity errors and unchanged WASM page counts during playback.
- [x] 3.4 Add bounded predictive decoding with a separate event cursor, initially 2 s ahead. Test dense chords, overlapping pedal releases and cancellation. Verify prefetch yields under pressure, reclaims unpinned samples first and never changes event order or triggers full-preset preload.
- [x] 3.5 Document the scalar comparison tolerance before optimization. Benchmark fixed SIMD mixing and gain against the same scalar fixtures, including tail lanes. Inspect emitted instructions and report frame counts, peak/RMS error, non-finite samples, clipping, p99 block time, CPU and size; retain only justified optimizations.

## 4. Transport, volume and public bindings

- [x] 4.1 Implement a bounded direct worker-to-worklet stereo pool with returned credits. Test partial final blocks, variable consumer sizes, stale generations and short tracks. Verify the producer cannot exceed the configured pool or send additional buses.
- [x] 4.2 Add Rust queue accounting and diagnostic snapshots. Inject producer delays below and above available depth; check frame continuity, exact missing-frame counts, minimum depth and recovery. Exclude priming, intentional silence, pause and normal drain from starvation.
- [x] 4.3 Implement per-player `setVolume` in the output path. Verify unity, half amplitude on both channels, muted advancement, short ramps on already queued audio, invalid inputs, isolation and persistence through pause, song and bank changes.
- [x] 4.4 Publish strict declarations and a plain JS module. Exercise `createPlayer()` and `play({ soundFont: sf3, midi })` directly in a click, plus `activate()` before delayed downloads. Verify start acknowledgement, denial and retry, SF3-only detachment, MIDI snapshot independence, invalid pairs and non-transferable banks.
- [x] 4.5 Implement song and bank lifetimes, pause/resume, replay and natural completion. Assert no lost or repeated passage, no new bank transfer on song-only changes, immediate old-bank silence, restart at zero according to intent and exactly one completion after final output.
- [x] 4.6 Cover late messages, rapid changes, preparation timeout, processor failure and double disposal with fault injection. Verify distinct abort and failure signals, all promises settled, no old audio and no retained worker, ports, timers or live context after disposal.
- [x] 4.7 Document and run the standalone example under a different base path without blog assets, storage or service worker. Add a third SF3 and then replace the entire bank list; verify identical player artifacts and MIDI bytes, no private APIs and no requests for site media.

## 5. Host and release integration

- [x] 5.1 Consolidate host bank data, publication, selection, descriptions and attribution. Test the current catalog, a single replacement and an added bank, invalid identifiers, unsafe paths, missing files or attribution and stale defaults. Document how to change banks without player or MIDI edits.
- [x] 5.2 Route the candidate music page exclusively through the public module. Test no eager SF3 fetch, last successful preference, stop before lookup, in-button progress, superseded tracks during one shared acquisition, failed switch and retry while playing or paused. The R2 baseline had no volume UI or preference; 5B supersedes that UI decision.
- [x] 5.3 Retain digest and size checks, verified legacy migration and cross-tab serialization. Verify two tabs share acquisition, interrupted or corrupt banks never commit, storage failure warns without blocking verified online playback, and unrelated edits keep unchanged bank digests.
- [x] 5.4 Integrate locked local and CI builds, companion URLs, WASM MIME, credits and output checks. Rebuild cleanly and compare hashes; verify no missing companions, inline scripts or dynamic code generation. Document build, source access and license notices, and demonstrate relinking with a modified library.
- [x] 5.5 Stage complete integrity-checked offline releases without prefetching banks. Exercise failed installs, two consecutive updates with a live old page, next-open activation and independent bank replacement. Verify no mixed release or interrupted playback and no deletion before verified replacement.

## 5A. Continuity and independent use after failed trials

- [x] 5A.1 Preserve both rejected matrices and reproduce the queue and pause failures with measured scheduling, memory and audio timelines. Record limits on causal attribution.
- [x] 5A.2 Separate startup, sustained reserve and immediate transport. Test cumulative delays, genuine starvation and recovery, pause inside EOF, rapid intent, control latency and exact playback. Reduce unnecessary PCM memory pressure and verify Hermite boundary equivalence.
- [x] 5A.3 Exercise a runnable standalone integration, cancellation and retry, host interactions, offline releases and third-party use with the revised candidate. Document migration and independently reproducible distribution.
- [x] 5A.4 Repeat quality, CPU, memory, foreground, background, switching and layout gates on the revised candidate and reconcile all earlier evidence before 6.6.
- [x] 5A.5 Resolve the extended replacement memory regression. Isolate device, worklet and renderer contributions. Verify bounded output reuse, per-song reset and stop-first replacement, including stale events, errors and teardown.

## 5B. Listening controls (development and static checks only)

- [x] 5B.1 Assign an explicit catalog bank to each of the 49 original scores by instrumentation. Statically reconcile references, filenames, order and titles.
- [x] 5B.2 Add a page-local 0–200% slider at twice the old default. Trace gain, mute, ramps, stereo peak protection and unchanged rendering statically.
- [x] 5B.3 Present both banks and their descriptions alongside automatic selection. Trace preference, selection, loading, retry and cancellation through the host.
- [x] 5B.4 Implement stop, repeat and sequential playback. Trace current-song natural end, pause, replacement, failure and last-track handling.
- [x] 5B.5 Run only `npm run code` and static review. Record results, listening suggestions and outstanding runtime verification. Leave formal acceptance paused.

## 5C. Clarity, controls and reproducible development

- [x] 5C.1 Trace gain and offline identity through sources and the existing release. Separate defects from listening hypotheses and document non-destructive update steps.
- [x] 5C.2 Refactor the Rust renderer and output; address real controller, interpolation, attack and mix issues without changing the gain limit, media, transport or tails.
- [x] 5C.3 Replace the control area with compact accessible controls and map 0–100% to the existing boosted range.
- [x] 5C.4 Replace build scripts with shared Nix inputs, checks, player, site, example, source release and offline relinking. Document migration, preparation and CI.
- [x] 5C.5 After development run strict static checks only. Record evidence, gaps and a user-run functional and matched listening checklist. Do not reuse earlier functional evidence for 5C.
- [x] 5C.6 Separate the installed package from the default preview app. Add strict packaging phases, installed-tree verification and a shipped-source relink check. Keep local and CI entry points aligned.
      Superseded (5C.7, not run to completion): preview and deliberate failure experiments are outside the offline replacement contract.
- [x] 5C.8 Separate all production packages and preview from the development graph. Keep explicit strict checks and CI on the same installed outputs, and document the command split.

## 5D. Shared resampling and listening trial

- [x] 5D.1 Remove the local Crychic checkout, its staged gitlink and the obsolete formatter exclusion.
- [x] 5D.2 Configure a 3× target only in the music room. Preserve the 0–100% display, normalized API, legacy boost, stereo-linked sample guard and unboosted unity. Add gain fixtures.
- [x] 5D.3 Replace per-channel interpolation selection in the private synthesis fork with one normalized eight-tap windowed sinc path. Cover sample positions, transposition, page and loop edges. Keep effects, timing, pan, sample data and velocity layers intact. Update the patch and notices.
      Superseded (5D.4, not run to completion): listening and browser acceptance are outside the offline replacement contract.

## 5E. Music room and optional track matching

- [x] 5E.1 Replace duplicate bank controls and disclosure with always-visible selectable cards and an accessible SVG transport. Preserve selection, progress, retry, mode and playlist semantics.
- [x] 5E.2 Provide an independent Nix command for offline whole-song measurement of each playlist entry with each actual bank. Ship no analysis in the browser; bind readings to all audio inputs.
- [x] 5E.3 Compile valid readings to fixed, peak-constrained stereo gains. Add an opt-in host control, retain volume and playback intent, and report unavailable measurements without applying stale gains.
- [x] 5E.4 Document generation, offline behavior and limits. Add focused fixtures. Run strict static checks and bounded short tests; record results and what remains untested.

## 5F. Playback reserve and default track matching

- [x] 5F.1 Increase the bounded stereo reserve without increasing the prime threshold. Interleave predictive decoding with refills, keep rendering urgent below the low-water mark and bound speculative event scans. Preserve the mix and starvation accounting.
- [x] 5F.2 Make complete, cacheable whole-performance measurements production inputs. Match by actual renderer, MIDI and bank. Fail incomplete production builds; retain the explicit export.
- [x] 5F.3 Enable peak-constrained track matching on page load, allow measured lifts beyond the raw 3× setting and keep the independent JS switch, slider and stereo-linked ramps.
- [x] 5F.4 Add focused fixtures for scheduling, continuity, metering, default control state, quiet songs, high crests, manual volume and dynamic range.
      5F.5 (full-catalog metering verification) was cancelled before execution. The approach is superseded by 5G; no metering or listening pass is implied.

## 5G. Score-based matching and lean playback

- [x] 5G.1 Replace offline metering with a bounded, controller-aware estimate during Rust score planning. Reuse PCM gain code from a Rust crate, preserve the stereo guard and reduce repeated work in scheduling and delivery.
- [x] 5G.2 Bind default matching and manual volume to the prepared score. Remove the meter, table, export and build dependencies; update focused fixtures and documentation. Lighten the drawing and add an accessible filled volume slider.
- [x] 5G.3 Perform one strict static/build and Firefox layout pass and one playback sample (one MIDI and bank, 10 s hard limit, no retries). Record evidence and limits; listening stays with Cuskiy.

## 6. Historical Firefox 161 trials (not evidence for the new sampler)

Superseded (6.1, not run to completion): listening and browser acceptance are outside the offline replacement contract.

- [x] 6.2 Compare representative recordings and event traces with the reference at matched rates and gain. Include dense passages, layered piano, pedal releases, missing percussion and quiet tails. Submit timbre differences for review; block cutover on missing detail or reduced quality.
- [x] 6.3 Compare 256 and 512 MiB decoded budgets with approximately 400 ms queues and 1024-frame blocks. Record actual parameters, hardware, Firefox version, sample rate, time to sound, peak pinned/decoded bytes, WASM pages, process memory, CPU, decode times and minimum queue depth. Verify no full-bank decode, unexpected capacity errors or real-time growth.
- [x] 6.4 Repeat dense chords, rapid switching and sustained foreground and background playback on both banks. Record durations and suspension state. Require zero unforced underruns during active playback and no accumulating live sessions or memory across repeated switches; investigate any failures before tuning.
- [x] 6.5 Drive keyboard and pointer controls, delayed readiness, disabled scripts and reduced motion. Measure layout, focus, contrast and target sizes in Firefox at 320 and 1280 px in both color schemes. Compare the normalized site tree against 1.1 and explain only intentional differences.
      Superseded (6.6, not run to completion): listening and browser acceptance are outside the offline replacement contract.

## 7. Independent sampler and single-engine cutover (offline only)

- [x] 7.1 Review standards, crates, source and license costs; define the architecture, limits, failure behavior, removals and offline gates before coding.
- [x] 7.2 Implement the independent zone compiler, paged PCM reader, voices, controls, DSP and effects. Keep transport and host behavior shared.
- [x] 7.3 Remove legacy implementations and packaging, update locks, notices, credits, relink and usage instructions. Migrate behavior tests and add generated offline fixtures.
- [x] 7.4 Run strict code checks, non-playing tests, OpenSpec and Nix validation, build both packages, compare the installed player and relink, inspect runtime and dependency closure.
- [x] 7.5 Compare scalar and released SIMD output through both WASM modules for generated material on every configured bank under hard deadlines. Record evidence, limitations and listening handoff.

## 8. Interactive transport and fidelity

- [x] 8.1 Reproduce and separate startup starvation, delivery, and context risks; compare mature designs, define costs, fixtures and gates before implementation.
- [x] 8.2 Remove score compensation, retain linked peak safety, raise host gain and improve rate conversion without changing authored expression. Compare at equal levels.
- [x] 8.3 Compare eligible GM alternatives and source provenance. Retain MuseScore unless a compatible improvement is supported by evidence.
- [x] 8.4 Bound lookahead, retain recent PCM for seeking, replay older state exactly and re-prime after starvation. Handle cancellation, output interruption and progress.
- [x] 8.5 Migrate credits; expose a native settings popover and a playable/rendered timeline with deferred seek and visible recovery.
- [x] 8.6 Check code, specs, tests, installed packages, offline signals, isolated Firefox playback, overload, interaction and teardown. Document results and handoff.

## 9. MIDI articulation and tuning (source and fixtures only)

- [x] 9.1 Pair overlapping strikes across layers and pedals; isolate key pressure and channel resets.
- [x] 9.2 Preserve controller state per RP-015 and implement per-channel RPN 0–2 data entry and relative adjustments.
- [x] 9.3 Add generated regression cases for release, reset, pressure and tuning without running them.

## 10. Playback under load and mix clarity (source and fixtures only)

- [x] 10.1 Smooth starvation boundaries in the stereo sink without changing transport, normal gain or counters. Reuse the callback queue snapshot and transfer list. Cover split callbacks, refill, drain and reset.
- [x] 10.2 Avoid redundant per-frame pitch and modulation work while preserving sample selection, active controls and voice timing.
- [x] 10.3 Accumulate voices in double precision, bypass dormant effects, focus the wet stereo image and reuse the sampler's interpolation for chorus. Add signal and tail fixtures without running them.

## 11. Complete render before playback (source and fixtures only)

- [x] 11.1 Render the complete protected stereo mix in a cancellable Worker with bounded transfers, a 256 MiB output limit and one Rust WASM module. Migrate offline fixtures and release inventory.
- [x] 11.2 Schedule cached blocks with native sources and one volume node. Preserve activation, pause, time, seek, replay, cancellation, replacement and final-tail completion.
- [x] 11.3 Surface render progress and capacity errors in both hosts, update integration and release docs and add transport regression coverage. Leave execution for separate authorization.
