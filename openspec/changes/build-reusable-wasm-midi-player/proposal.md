# Proposal

## Why

A site should be able to play its own MIDI and SF3 through one byte API. A patched general-purpose engine couples the sample cache to its private voice machinery. Replace it with a focused Rust sampler using unmodified parsing, decoding and DSP libraries. Changing the engine does not establish why playback stalled.

## What Changes

- Preserve the existing controls, linked ceiling and shared Nix packaging. Verify the engine offline and exercise the transport in short, isolated Firefox runs with generated fixtures. Listening and release approval remain separate.
- Provide a self-hostable browser module with typed JavaScript bindings. With bytes ready, a caller uses `const player = createPlayer(); await player.play({ soundFont: sf3, midi });`. A host that fetches media later can activate audio first. The same player handles pause, resume, replacement and disposal. No blog code, fixed bank list, network convention or UI is required.
- Keep the independent player's normalized volume control. Add opt-in stereo-protected gain for the blog, a volume slider, explicit per-song recommendations behind an automatic choice, selectable bank cards, an SVG transport and a choice of stop, repeat or sequential play. **BREAKING**: remove the score correction, its API and toggle. Use protected 9× blog gain. Separate optional artist metadata, move settings to a popover, render the complete song before playback and suppress aliases before sample decimation. No audio measurement in builds, publication or playback.
- Move scheduling, sample decoding, synthesis, effects and linked peak protection into a pure Rust WebAssembly core with a thin browser binding. Reuse MIDI, SF3 metadata, Vorbis, filter, reverb and gain crates. Own the zone, modulation, paged oscillator and voice lifetimes. Bound decoded memory at sample granularity and deliver only stereo audio to native Web Audio buffers.
- Make the blog a consumer of that same public API. The host owns its bank catalog, files, credits, selection, downloads, progress, integrity, persistence and offline releases. Keep the two existing banks as data, not special cases, and preserve the original tracks and their presentation.
- **BREAKING** for the internal playback integration: replace the file/key-based SpessaSynth session and worker protocol. Remove both legacy implementations, the fork patch, engine dependencies and fallback paths as part of development. Replace the old playback gate with generated offline tests against the installed module. Keep accurate historical sample provenance. Slight timbre changes are acceptable; reducing sample quality or losing MIDI expression is not.

The [first candidate](evidence/diagnosis.md) failed both real-time matrices. Trade fast startup for a complete, reusable performance. **BREAKING**: remove the output worklet, its WASM module, queue statistics and rebuffering state. Cap the current stereo performance at 256 MiB including releases. Keep the standalone example runnable and preserve the failure evidence. The generated offline checks replace the former real-time cutover gate; they cannot establish interruption-free browser playback.

## Capabilities

### New Capabilities

- `web-midi-playback`: Control a reusable byte-driven player, replace media, handle asynchronous failures and release browser resources.
- `soundfont-rendering`: Render one isolated SF3 with expressive MIDI, bounded sample residency and measurable stereo delivery.
- `music-room`: Integrate the public player with configurable host banks, listener controls and coherent offline releases.

### Modified Capabilities

None. This repository has no existing OpenSpec capabilities.

## Impact

- Replace the engine-specific portions of `src/client/audio.ts`, `src/client/playback.ts` and `src/worker/synth.ts`. Adapt the music page, asset definitions, build, preview MIME handling, service worker and tests. Preserve the host's dedicated download worker and verified bank cache.
- Add a pinned stable Rust build targeting `wasm32-unknown-unknown`, measured SIMD optimizations, typed bindings, a bundled render worker and license-specific source and relink materials. Do not link native audio libraries. Update dependency metadata, CI, output checks and usage documentation during implementation.
- Target Firefox 161+ on static hosting without shared memory or special isolation headers. No SF2 support, visitor file picker, engine selector, public package release, hosting change or MIDI rewrite. No physical audio output, song-based tuning, library playback runs or deployment.
