# Design

Status: Complete render before playback (task group 11). Prior transport evidence is historical.

## Context

See [proposal](proposal.md). Before the migration, `src/client/audio.ts` loads media by build-injected keys and constructs a SpessaSynth sequencer. `src/client/playback.ts` owns the click-time audio context, queue and teardown; `src/worker/synth.ts` disables whole-song preload. The client requests a 512 MiB decoded cache, a stereo destination and about 400 ms of audio. These settings do not establish the cause of the reported stalls. See the [rejected first candidate](evidence/diagnosis.md) for subsequent browser evidence.

The verified bank download worker, selection and versioned offline release belong to the host, not the instrument.

## Goals / Non-Goals

**Goals:** A small public module usable from plain JS, the same interface for the blog, and a bounded audio path with measurable failure modes. Separate the lifetime of a player, a bank and a song. Keep rendering decisions independent of file names and site conventions.

**Non-Goals:** A GUI library, media downloader, registry of engines, inferring instrumentation at playback, mixing banks, SF2 import, general MIDI editing, network service or package distribution. No browser-specific alternative backend.

## Decisions

### 1. Bind bytes, not site assets

Use a self-hosted ES module with strict TypeScript declarations. Resolve the module's own worker and WASM companions relative to its emitted URL, never the page root. The caller chooses how to obtain bytes and can add banks without rebuilding the module. A URL-based player would entangle progress, credentials, storage and update policy. A PCM-only interface would force each caller to solve audio activation and delivery.

Public contract for [web MIDI playback](specs/web-midi-playback/spec.md). The [entry point](../../../player/web/index.ts) and [meter types](../../../player/web/protocol.ts) generate the shipped declarations.

```ts
type State = "empty" | "preparing" | "bank-ready" | "ready" | "seeking" | "interrupted" | "playing" | "paused" | "ended" | "failed" | "disposed";
type Failure = "input" | "state" | "activation" | "bank" | "midi" | "capacity" | "length" | "timeout" | "output" | "disposed";
interface PlayerError extends Error {
  readonly code: Failure;
}
interface PlaybackStats {
  readonly sampleRate: number;
  readonly durationFrames: number;
  readonly renderedFrames: number;
  readonly playedFrames: number;
  readonly peakDecodedBytes: number;
  readonly peakPinnedBytes: number;
  readonly wasmBytes: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly discarded: number;
  readonly saturatedVelocities: number;
  readonly longestRenderMs: number;
  readonly longestPredictionMs: number;
}
interface MidiPlayer {
  readonly state: State;
  readonly volume: number;
  activate(): Promise<void>;
  clearSoundFont(options?: { readonly forgetMidi?: boolean }): Promise<void>;
  setSoundFont(sf3: ArrayBuffer): Promise<void>;
  clearMidi(): void;
  setMidi(midi: ArrayBuffer): Promise<void>;
  play(input?: { readonly soundFont: ArrayBuffer; readonly midi: ArrayBuffer }): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setVolume(gain: number): Promise<void>;
  stats(): PlaybackStats;
  dispose(): Promise<void>;
}
export declare function createPlayer(options?: {
  boost?: boolean | number;
  onProgress?: (stats: PlaybackStats) => void;
  onState?: (state: State) => void;
  onError?: (error: PlayerError) => void;
}): MidiPlayer;
```

Minimal standalone **external JS module**. The host supplies two buffers and calls `start` directly from a trusted click, handling rejections in its own UI. Paths are illustrative; deploy the built module directory together.

```js
import { createPlayer } from "./player/index.js";

const player = createPlayer();

export async function start(sf3, midi) {
  await player.play({ soundFont: sf3, midi });
}

export const changeBank = (bytes) => player.setSoundFont(bytes);
export const changeSong = async (bytes) => {
  await player.setMidi(bytes);
  await player.play();
};
export const pause = () => player.pause();
export const resume = () => player.play();
export const volume = (value) => player.setVolume(value);
export const close = () => player.dispose();
```

`setVolume(0.5)` requests half the configured amplitude, not half perceived loudness. The manual range is finite [0, 1], initially 1. Zero mutes without pausing. The standalone default is unity. Numeric `boost` accepts [1, 64]; true retains 2× and false selects unity. The blog requests 9× at full scale; 50% scales the protected mix by half (4.5× only for in-range samples). Retain only the manual fraction across replacements on this page, not in storage.

When media must be downloaded, call `player.activate()` directly from the gesture **before** awaiting the host's I/O, await activation and then call the same `play({ soundFont: sf3, midi })`. The optional error callback reports failures after a command has settled. Handle command rejections separately.

**Ownership:** accept whole nonempty, non-shared ArrayBuffers. Read each argument once and reject aliasing, invalid state, detached buffers or out-of-bounds lengths before replacing anything. Snapshot the MIDI synchronously, then take the SF3 with `ArrayBuffer.prototype.transferToFixedLength`. Do not transfer both: a [structured transfer list](https://html.spec.whatwg.org/multipage/structured-data.html#structuredserializewithtransfer) processes detachments in order, not as a reversible transaction. Reject a non-transferable bank without altering the existing session. Only successful acceptance detaches the caller's SF3. A subsequent denial, parse failure or cancellation does not return it. Retry with fresh bank bytes when needed. The caller retains its MIDI and can immediately reuse or change it.

Keep the private MIDI snapshot for replay across bank workers and send a bounded copy for parsing. Transfer the bank onward to the worker and copy into its pre-sized WASM input region once; drop the transport buffer. Include that transient overlap in peak measurements. No second bank for recovery.

### 2. One public player, one bank session, explicit acknowledgements

The player holds volume, intent, current MIDI snapshot, activation and one reusable stereo output. A bank owns its worker, renderer WASM heap, sample cache and effects. A song owns its event cursor, voices, rendered buffers and scheduled nodes. The player can keep an unlocked, idle audio context across bank changes; never retain the old synth or queued sound. Closing and re-opening a context only after an asynchronous fetch risks losing user activation.

- Start in `empty`. `activate()` explicitly starts or resumes `AudioContext({ latencyHint: "playback" })` in the gesture before any lazy work. It does not fetch media or play. Bound activation waits (3 s); retry denial on another gesture. Standalone `setSoundFont` requires activation.
- `play(pair)` is one command, **not** a chain of public setters. Accept the pair synchronously, invalidate the preceding session and its MIDI, and initiate activation in the same gesture before the first await, reusing a previously unlocked context. With a single generation prepare only the submitted pair, render to completion and resolve at `playing`, not at EOF. A failure after submission never revives the old song. Without arguments `play()` starts, resumes or replays the prepared song; reject if either input is absent.
- `setSoundFont` invalidates the prior bank at acceptance, enters `preparing` and resolves at `bank-ready` if no song exists. With retained MIDI, re-parse at zero and acknowledge `playing` after complete rendering or `paused` at zero according to intent. Treat an ended or never-started song as not playing. `clearSoundFont` immediately disconnects output, revokes tokens, terminates the old worker and releases references; its promise acknowledges cleanup in `empty`. Keep only player-level data. By default keep MIDI and intent; with `forgetMidi: true`, clear both so the host can make a fresh selection. A host reusing the player calls it **before** waiting for a new download. A host discarding the entire player calls `dispose()` instead. Serialize replacement behind teardown, never behind obsolete I/O.
- `setMidi` requires a prepared bank. On acceptance stop the old song, discard its rendered blocks and snapshot, reset effects, controllers and voices, then prepare the new song at zero in `ready`. Do not auto-start. `clearMidi()` cancels the song before a new download. Invalid MIDI or audio exceeding 256 MiB leaves a usable bank in `bank-ready` with no stale song. Play schedules or resumes; playing again after `ended` rewinds. Pause stops consumption without draining, acknowledges the next unplayed position and suspends idle output. Resume must not re-render cached frames. A replacement flushes rather than drains. Deliver `ended` only after the final valid frames and bounded effects tail finish on the audio clock.
- Tag each command, acknowledgement, terminal event and PCM block with bank and song generations and a sequence number. New bank operations supersede pending bank and song work; a new song supersedes earlier song work. Cancel displaced promises immediately with `AbortError`, never as an active failure. Reject incompatible operations with `state`; the host retains only the latest song request while a bank is preparing. Make repeated play/pause intent idempotent and invalidate pending suspension on resume. Volume is independent; resolve when its target is accepted, not after the ramp. Reject invalid gain with `input` without changing transport.
- Notify state transitions once. Use structured errors with actionable messages; reject failed commands, and notify `onError` for asynchronous failures outside a command. Avoid double-reporting. On a bad bank, exhausted resources, lost worker, output error or stalled preparation (30 s without progress, excluding host downloads), silence and release the affected session, enter `failed`, retain the committed song and intent for retry with new bank bytes. Do not resume a previous bank. Failures before acceptance do not destroy a working session.
- `dispose` invalidates all outstanding generations synchronously, drops the snapshot, closes the context, unregisters handlers and clears timers. Return the same cleanup promise on repeated calls. No new work or callbacks after terminal notification; reject further commands with `disposed`. Read-only snapshots remain accessible. The host guards its own asynchronous fetches separately: a late call with old bytes cannot be recognized as stale by the module.

### 3. Keep the renderer in a dedicated worker

```text
host bytes and commands -> typed JS binding -> dedicated worker
  Rust WASM: MIDI timeline -> sample planner -> voices and effects
             -> stereo mix -> linked boost protection
  bounded transfers -> AudioBuffers (one song, including release)
  only after EOF: AudioBufferSourceNodes -> GainNode -> destination
```

Use pure Rust for all audio computation and dependencies. The binding only coordinates browser I/O, lifecycle, typed commands and callbacks. Do not put decoding on the device deadline. Use a small internal WASM interface with scalar commands and checked offsets into module-owned regions; no native library or host filesystem. Expose only the typed player to consumers, never raw pointers.

**Library decisions, reviewed 2026-12-13.** See the [build and licensing inventory](../../../player/DEPENDENCIES.md).

- **Synthesis:** own a small sampler rather than rebasing an engine fork. [RustySynth-ext](https://docs.rs/rustysynth-ext/1.5.0/src/rustysynth_ext/soundfont_sf3.rs.html) also decodes entire banks. The unmodified [soundfont metadata types and default modulators](https://docs.rs/soundfont/0.1.0/soundfont/raw/default_modulators/index.html) are independent of any synthesizer.
- **DSP:** crates.io source inspection: [biquad 0.6.0](https://docs.rs/biquad/0.6.0/biquad/) (2026-03, MIT option, num-traits/libm) implements the [RBJ low-pass](https://www.w3.org/TR/audio-eq-cookbook/) with changeable direct-form-I coefficients. [freeverb 0.2.0](https://docs.rs/freeverb/0.2.0/freeverb/) (2025-10, MIT, no dependencies) provides rate-scaled stereo returns with f32 storage and per-frame processing. Include its [upstream notice](https://github.com/irh/freeverb-rs/blob/f6148740d5ed09162be75277827ffb3616839cae/LICENSE), omitted from the crate. Neither introduces native audio. [FunDSP 0.23](https://docs.rs/fundsp/0.23.0/fundsp/) adds a graph framework for one remaining effect. Use Smith's [modulated delay taps](https://www.dsprelated.com/freebooks/pasp/Chorus_Effect.html) on one bounded chorus line instead. [Rubato 5.1.1](https://docs.rs/rubato/5.1.1/rubato/) is a stream resampler, not random access over discontiguous pages with intra-block pitch changes and loop history. Keep the normalized [windowed sinc](https://www.dsprelated.com/freebooks/pasp/Windowed_Sinc_Interpolation.html) reader: 256 phase intervals with interpolated weights. Preserve exact integer reads at unity and below; apply the rate-dependent kernels in §6 before decimation.
- **Scores:** [midly 0.5.3](https://docs.rs/midly/0.5.3/src/midly/lib.rs.html#134-163), Unlicense, default features off, no Rayon. Use the [borrowed track iterator](https://docs.rs/midly/0.5.3/src/midly/smf.rs.html#262), strict parsing and bounded event collection rather than retaining a self-referential parse tree. Verify all existing files early. The original library exposed two compatibility cases (2026-12-12). In three.mid, 77 otherwise framed Note Ons contain velocity bytes 128–152. Only when strict parsing fails, accept a Note On with a valid key and velocity in 128–159, saturate to 127 in a seven-byte scratch event, reparse strictly and count it. Preserve running status and every following event. Never mask the high bit (128 would become note-off), change the file, recover a bad key or skip an error. In canon.mid the universal master volume is unity and master balance is centered, so both commands preserve the device defaults. Reject unsupported system messages. See [timing evidence](evidence/inputs.md).
- **Bank metadata:** [soundfont 0.1.0](https://docs.rs/soundfont/0.1.0/src/soundfont/raw/hydra/sample.rs.html#47-60), MIT, recognizes compressed sample link types. Use the metadata reader with checked offsets, lengths, loops, preset/zone references and resource limits. Reject invalid inputs with media-specific errors before indexing. Do not load a copied PCM image of the compressed bank.
- **Vorbis:** use [Lewton 0.10.2](https://docs.rs/crate/lewton/0.10.2/source/Cargo.toml), MIT or Apache-2.0, with synchronous Ogg packet reading. Its [generic packet API](https://docs.rs/lewton/0.10.2/src/lewton/inside_ogg.rs.html#179) supports [float output](https://docs.rs/lewton/0.10.2/src/lewton/samples.rs.html#86), without a general multimedia framework. Verify granule trimming, stereo linking and loop boundaries against reference samples. Its [temporary vectors](https://docs.rs/lewton/0.10.2/src/lewton/audio.rs.html) are not a fixed scratch arena. Measure worst-case allocation and reuse or adapt scratch if needed. Do not assume packet decoding is allocation-free.

Use one tempo-aware timeline for lookahead and dispatch. Maintain a rational frame cursor at the actual output rate, accumulate fractional ticks, preserve stable track/event order at equal times and handle tempo changes, resets and supported system events. Do not schedule by JS timers. Split 64-frame mixing slices at event boundaries and at end-of-score. Keep the output envelope and sample position continuous across splits.

Resolve requested bank/program first. For missing drums try the selected bank's standard percussion kit, then for unresolved parts try the corresponding melodic program in bank 0, then bank 0/program 0, then the first usable preset ordered by bank and program. Apply the same rule after resets and to prediction. Resolve percussion explicitly even on a one-preset bank. Reject a bank with no usable preset; never borrow another bank or fill missing key ranges with unrelated samples.

### 4. Replace eager import with sample residency

Compile [SoundFont generators and modulators](https://www.synthfont.com/sfspec24.pdf) into immutable regions. Intersect key/velocity ranges at the preset and instrument levels. Resolve local over global within each level, apply instrument defaults, then add preset adjustments. Replace identical modulator routes (including zero amounts) within a level, add the preset level separately. Apply the default concave negative 960-centibel route once: at nonzero velocity v the amplitude ratio is (v/127)². It is not an additional multiplier after evaluating the bank. Preserve recorded levels, even where soft samples are themselves quieter. A layer count alone tells us nothing about recording gain. No upward compression, per-layer correction or hidden preset tuning. Sources include key, velocity, pressure, bend, bend sensitivity and CCs; use linear, concave, convex and switch curves, with linear or absolute transform. Reject unsupported sources, destinations and reserved or unused generator IDs, including those used as modulation targets. This is not a claim of full SF2 compliance.

Implement the sample player in the existing single-threaded render crate. Each voice owns fractional position, traversed-loop history, key/pedal state, pitch, two delay/attack/hold/decay/sustain/release envelopes, modulation and vibrato LFOs and filter state. Use SF timecents and centibels; render release from the current level. Respect held-only and continuous loops, tuning, sample offsets, exclusive classes, stereo placement and sends. Resolve control changes at their frame, updating running modulation without retriggering envelopes. Preserve program changes for future starts only. Use equal-power pan and one mix headroom factor, two shared effect returns and the existing release drain. No device-side synthesis or new TS DSP.

One region selector serves prediction and dispatch. Admit all selected layers before committing a note. Each voice pins normalized f32 pages by shared ownership. Recycle storage only after the last reference drops. Read loop neighbors across a page or active wrap, never across samples. Cap preset expansion at 131072 zones and each input zone at 13 modulators. Unsupported or malformed metadata, invalid sample windows, exhausted reservations, non-finite output or render-time memory growth fail the session. No partial stereo starts. No root-name, count, media fingerprint or song checks.

Allocate a fixed heap per bank before rendering; reserve compressed input, metadata, event and voice limits, scratch, effect state and transport separately from decoded storage. Check arithmetic and capacity before committing. Use a bounded allocator with stable addresses for referenced PCM. Track actual allocated bytes including padding. Do not grow linear memory, move live samples or decode during playback.

1. Predict from a separate cursor over the same event stream, up to 2 s ahead. Decode in slices of at most 32 packets, yield between render batches and cancel obsolete work. Prediction must not mutate audible MIDI state.
2. Admit a note's required zones together. Pin pending starts and every active, sustained or releasing voice until the renderer releases its last reference. Prefer near-future samples over distant predictions; evict least-recently-used unpinned data first. Count hits, misses, peak pins and speculative work discarded.
3. Cancel speculation before rejecting mandatory work. If the full required set cannot fit even after reclaiming eligible space, fail with `capacity` before partial note dispatch. Never downsample, collapse velocity layers, steal active voices to fit or fetch another bank. Record the failure and revisit sizing before acceptance.

Use **512 MiB** of 64 KiB decoded pages, including partial-page slack. [Firefox trials](evidence/resources.txt) excluded 256 MiB: the dense piano score simultaneously pins 357 MiB. This is not a process memory cap. The [native stress pass](evidence/rendering.md) also ruled out 512 voices; reserve 4096 and use a fixed 0.1 synthesis gain for mix headroom. The [level comparison](evidence/fidelity.md) documents the resulting change at unity output. No per-bank or content-dependent gain in the renderer.

### 5. Render once, schedule the finished performance

The [previous measurements](evidence/transport.md) concern a real-time producer. Trade start latency and memory for independence from producer deadlines. No streaming fallback, persistent song cache or worklet. Render only the requested MIDI and bank at the context rate. Keep the decoded sample pool separate from the **256 MiB** current-song budget: at 8 bytes per stereo frame, 33554432 frames including all releases. Reject oversized scores up front and count actual frames through EOF, including partial blocks. At 48 kHz this is about 699 s. This is not a total process limit.

Use one bounded transfer at a time, with the next request acknowledging consumption. Return progress even when a batch is not full. A changed song supersedes unfinished work on the same bank. Never expose a partial performance for playback. Reset the preparation watchdog only on forward progress. Drop the song buffers on failure or replacement.

For boosted players the renderer reads one block ahead. Link the peak ceiling across both channels, inspect current and next 256-frame windows, reach a lower ceiling by the boundary, release by at most min(boost, 3) per 80 ms and ignore stale padding. Preserve the existing 0.98 sample target, unity bypass and fixed host boost. The manual gain now scales the protected result, not the input to the ceiling: turning down a limited passage also turns down its peaks. Use one native GainNode per player with a short smooth transition. No normalization or true-peak claim.

Schedule [one-shot sources](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start) for every remaining buffer against one origin plus integral frame offsets. Stop and disconnect superseded sources before replacement. Pause with [context suspension](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/suspend) so the clock and remaining schedule freeze together. Rebuild only the schedule on a seek or replay, not synthesis. Only the current final source signals natural end. Expose the score end for seeking and play out the full tail. Read progress from context time; UI timers never drive audio. Drop queue-only metrics rather than reporting perfect device delivery.

### 6. Keep the blog a host, not a privileged client

Use one ordered host catalog with stable identifier, local SF3 path, display label, optional note, attribution source and a single default reference. Validate uniqueness, safe paths, required files, credits and default at build time. Generate media descriptors, controls, accessible notes, storage messages and credits from that source. Retain existing identifiers and default to automatic selection for the blog. Show full names on the cards and in credits. Use the optional short label for the resolved bank in the player. Reserve `auto` as a host policy, never a downloadable bank. With more than one bank, offer automatic selection and indicate its effective bank. Each playlist entry has a required `soundFont` checked against the catalog. Preserve the original scores and titles. The playlist recommends Salamander for solo acoustic piano and MuseScore for other instrumentation, including drums and electric piano. These are editable choices, not a runtime classifier.

Automatic without a current song waits for a selection. A manual choice applies across songs. Save the chosen policy only after successful preparation; a policy change resolving to the same prepared bank preserves playback. At natural end only, consult the current page-local mode: stop by default, repeat through the existing player or select the next listed file without wrapping. Use the ordinary selection path, including automatic resolution. Do not advance on pending selection, stale replies, pause or failure.

Use a small eager activation binding, lazy runtime loading, the existing host download worker and the public calls above. On first click call `activate()` before media I/O. Keep the same player across selections. Call `clearSoundFont({ forgetMidi: true })` immediately before lookup to cancel pending commands and drop the old MIDI, intent and bank. Activate during the click, share only the promise for `setSoundFont`, then call `setMidi` and optionally `play()` for the latest request. This keeps bank preparation independent of the first song click and avoids the automatic replay of retained MIDI during a bank switch. Update pending UI on click. Dispose on pagehide or fatal failure. Retain the bank after a rejected song. Persist `blog-music-soundfont` only after successful bank preparation. A failure leaves the selected button available for retry. Reuse one bank acquisition across track clicks. If the track changes during acquisition, only the latest request may submit MIDI. Check request identity immediately before handing off bytes and on every progress, completion and error callback. Preserve keyboard use, title motion and storage warnings.

Keep digest-keyed bank caching, size and SHA-256 checks, cross-tab request serialization, legacy verification and replacement only after successful storage. Do not put SF3 in the shell. Include the binding, all split modules, the renderer WASM, worker, notices and all MIDI in the integrity-versioned music release. Serve `.wasm` as `application/wasm` in preview and verify static-host MIME. Stage and verify before publishing a release; pin live pages to matching assets until navigation or close. The current network-first HTML and single previous-cache retention alone cannot guarantee consistency across multiple updates. For controlled navigations serve a committed release, revalidate for the next open, and retain referenced versions until clients release them. A failed update must leave the working release usable.

Display title and optional artist independently. Keep transport and bank buttons direct; use a declarative native popover for volume and completion modes, not an ARIA menu of mixed widgets. Place the compact timeline directly under the transport buttons. Keep both native ranges at full touch height and underline the current reading for keyboard focus instead of outlining the hit area. Retain native rendering in forced colors. Use CSS percentage attributes; input previews, change seeks. Show progress during synthesis, then follow the context clock during playback. Remove the score gain, including its WASM ABI, public options, statistics and host policy. Keep RustAudio dasp_sample for protected stereo.

**Fidelity.** [Smith](https://ccrma.stanford.edu/~jos/resample/Implementation.html) and [SpeexDSP](https://github.com/xiph/speexdsp/blob/master/libspeexdsp/resample.c) motivate scaling sinc cutoff by the inverse stride before downsampling. A stream resampler cannot see a voice's looping history. Retain unity and interpolation Lanczos-4. Compare DC-normalized Lanczos windows at 48 kHz, stride 2, 6 and 18 kHz. Ideal double precision pass / stop response: 8 taps −0.525 / −26.16 dB; 12 +0.096 / −41.70; 16 +0.033 / −45.97; 24 −0.016 / −56.40. Choose 16 for typical upward strides, 32 above 2, with bounded phase and cutoff tables; extreme ratios cannot have ideal rejection with a finite filter. Check a real reader against the same probe, not just the formula. Preserve the bank's velocity law, sends, attack and stereo image; test equal-level steps, chord separation and release rather than adding post-effects. Historical queue and starvation experiments do not establish native playback continuity. Test slow preparation, precise scheduling, paused seeks, replay, replacement and teardown separately.

### 7. Reproduce and distribute the build

Use Nix to model the pinned inputs, compiler, sampler, offline Rust sources, browser artifacts, media-free demo and site as dependencies, not as a wrapper around the old scripts. Share the actual WASM recipe with recipients. See [the static review](evidence/clarity.md) for the migration and verification boundary.

For 5C.8, follow the separation in the local Crychic reference: its package module builds the deliverable, its wrapper provides the executable and its dev module runs checks separately. Use lazy Nix attributes and the existing pins here, not the reference project's Go, cross-platform installers, cache, hooks or extra flake dependencies. The static package and default preview app depend only on production inputs. Syntax is parsed by the compilers; declaration emission skips the separate TypeScript semantic pass. A Rust compilation or content error remains fatal. This supersedes the preview/build code-check rule in AGENTS.md section 1.3 at the owner's request. Keep full checks mandatory for CI and explicit check targets. The archived standalone flake needs no blog development module.

Keep the static package (`nix build`) separate from its preview app (`nix run`). Keep the release input immutable. The generator owns the staging directories; installation copies the tree, never moves it out of the build directory. Run the installed output audit, including player identity and file inventory, as an independent flake check after fixup. Tests and relinking from the actual source archive are separate checks. Pages uploads that same output. See the pinned [install checks](https://github.com/NixOS/nixpkgs/blob/f4a03c008967841f2a0b3cb7c436fc6fc31671f6/doc/stdenv/stdenv.chapter.md#L1091-L1109), [static site](https://github.com/NixOS/nixpkgs/blob/f4a03c008967841f2a0b3cb7c436fc6fc31671f6/pkgs/by-name/be/bentopdf/package.nix) and [WASM](https://github.com/NixOS/nixpkgs/blob/f4a03c008967841f2a0b3cb7c436fc6fc31671f6/pkgs/by-name/tp/tpsecore/package.nix) examples.

Pin Rust 1.100.1, the `wasm32-unknown-unknown` target, a locked Cargo graph and build flags. Build one renderer module. Check the resolved feature graph and emitted imports for native audio dependencies, OS services, unwinding assumptions and threads. Use fixed memory limits and fallible reservation; report traps or out-of-memory worker loss as session failure. Never depend on destructors running after a WASM trap. Reproduce local and CI artifacts from clean inputs and document compiler, CLI, hashes, size and target features. Ship strict ES bindings and declarations, external WASM and a companion manifest. Keep output checks for missing files and dynamic code.

Include corresponding sources, dependency notices and reproducible offline relink instructions. Keep bank licenses and truthful conversion history separate.

## Risks / Trade-offs

- **Precision differences** → test levels and timing independently of bank identity. Release timbre and subjective perception still need owner review.
- **Memory pressure or scheduling spikes** → report actual peaks and preparation time, including bank teardown and rapid replacement. A fixed cache and SIMD are hypotheses, not evidence of smoothness.
- **Browser lifecycle and stale output** → test activation, suspension, pending messages and worker failure on Firefox 161 with ordinary static hosting. Distinguish browser suspension from preparation.
- **New toolchain and distribution obligations** → block release on missing reproducibility, notices or relink evidence. An alternative engine requires a new decision, not an automatic fallback.

## Migration Plan

1. Remove the legacy browser engine, audio/playback adapters and synth worker; remove the patched Rust engine, effect dependencies, extraction, patch and build/lint exclusions. Update locks, notices, credits and relink instructions. The music page and standalone module share one implementation. Preserve historical evidence and media attribution.
2. Run strict Rust, TypeScript, formatting, Nix and OpenSpec checks plus non-playing unit/integration tests. Compare the installed site player with the standalone release and relink from the shipped source. No real MIDI performance, physical audio device, full-library pass or deployment. Rollback means restoring a complete matching release, never a runtime switch.
3. Controlled tests: exact note event positions at 63/64/65; oscillator, loop and page seam absolute error below 1e-6 against independent samples; default velocity ratios within 0.1%, zero override removes the route; test pedals, channel isolation, pressure, pitch, filtering, sends, release, capacity rejection and pin rollback. Use a program-generated short SMF and enumerate the host catalog. Feed the final renderer offline at 48 kHz with unity and blog boost. Bound each run by 10 seconds wall time and at most 10 seconds of samples. Require both channels nonzero, a detectable onset within the first 500 ms for the test instrument, no non-finite or out-of-range output, peak ≤0.98001, zero missing frames and no linear-memory growth after preparation. Pin peak ≤ decoded peak ≤512 MiB. Compare scalar and SIMD at equal frame count and maximum absolute error ≤1e-5. Where protection does not engage, boosted PCM equals unity times the fixed gain within 1e-5. Record segment RMS and peaks, channel energies, onset, cache and WASM bytes; report rather than equalize differences between banks. Do not infer audibility, full playback or browser performance from these tests.

## Toolchain and browser evidence — 2026-12-12

These are source findings and proposed experiments, not results from a local build or Firefox run. The [Rust release index](https://blog.rust-lang.org/releases/) lists [1.100.1, November 27](https://blog.rust-lang.org/2026/11/27/Rust-1.100.1/) as the latest stable patch on the research date. [Wasm 3.0](https://webassembly.org/news/2025-09-17-wasm-3.0/) is a standard, not a single browser capability. Check [finished features](https://github.com/WebAssembly/proposals/blob/main/finished-proposals.md) and individual [Firefox support records](https://github.com/mdn/browser-compat-data/tree/main/webassembly) separately.

| Candidate and evidence                                                                                                                                                                                                                                                                                            | Decision and measurement                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rust [1.100 allocator API and DropGuard](https://blog.rust-lang.org/2026/11/12/Rust-1.100.0/)                                                                                                                                                                                                                     | Use a drop guard to unwind partial pin reservations on ordinary errors; dismiss on commit. Inject a failure after each reservation and compare pin counts. Prefer pre-sized slot storage over a custom allocator: allocator-aware Vec/Box do not constrain dependencies' default allocations. Record worker memory pages through playback. |
| [Rust browser target](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html) vs [1.100 WASI Preview 3 Tier 2](https://github.com/rust-lang/rust/blob/1.100.1/RELEASES.md)                                                                                                                  | Use browser core modules, bulk memory (Firefox 79) and bounded typed-array views. WASI adds host expectations without solving audio scheduling. Inspect imports and measure copied bytes, peak input overlap and startup.                                                                                                                  |
| Stable [wasm32 intrinsics](https://doc.rust-lang.org/stable/core/arch/wasm32/fn.f32x4_mul.html), fixed SIMD (Firefox 89) vs relaxed SIMD (146) and [nightly portable SIMD](https://doc.rust-lang.org/std/simd/)                                                                                                   | Start with `-Ctarget-feature=+simd128` for contiguous mixing and gain, scalar tails and a separate scalar reference build. Do not require nightly or relaxed rounding. Inspect instructions and compare CPU, p99 block time, code size and fidelity. Keep explicit intrinsics only for demonstrated wins.                                  |
| [wasm-bindgen 0.2.130](https://github.com/wasm-bindgen/wasm-bindgen/releases/tag/0.2.130) adds typed Promise rejection; [JSPI in Firefox 153](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/153#webassembly) can suspend WASM                                                                 | Keep asynchronous work in the binding; use synchronous render calls and native streaming compilation (Firefox 58). Neither Promise integration nor generated object wrappers remove PCM copies. Prefer the narrow interface; compare startup, glue size and cancellation behavior before introducing generation tooling.                   |
| [Buffer transfer and detached checks](https://github.com/mdn/browser-compat-data/blob/main/javascript/builtins/ArrayBuffer.json) (Firefox 122), [resizable WASM buffer views](https://github.com/mdn/browser-compat-data/blob/main/webassembly/api/Memory.json) (145), multiple memories (125) and memory64 (134) | Use single-bank transfer and fixed WASM32 memory. Resizable views do not eliminate growth pauses and extra address space does not reduce residency. Record detach behavior, page counts, rendered buffer size and peak process memory under replacement.                                                                                        |
| [Scheduled audio](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode), [AudioContext compatibility](https://github.com/mdn/browser-compat-data/blob/main/api/AudioContext.json)                                                                                                          | Do not rely on `playbackStats` or `renderSizeHint` in Firefox 161. Compare integer start frames across buffer seams. Delay rendering and confirm no source starts early. Do not infer hardware delivery from context time.                                                                                                                    |
| [Isolation requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated) and [experimental memory control](https://github.com/WebAssembly/proposals#phase-1---feature-proposal-cg)                                                                                                   | No shared buffers or thread requirement on ordinary static hosting. Do not count on page-discard proposals to reclaim a bank. Verify transfer reuse and worker teardown without isolation headers, including repeated switches.                                                                                                            |

Check the shipped module and the exact Firefox 161 floor rather than assuming support from a newer browser. Keep a build manifest with the researched pins and record any later differences before implementation.
