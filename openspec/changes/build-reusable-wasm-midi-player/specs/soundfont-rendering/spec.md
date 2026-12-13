# Spec Delta

## Purpose

Render expressive MIDI from one selected SF3 at a time while keeping sample residency bounded and making interruptions and output quality measurable.

## ADDED Requirements

### Requirement: Independent Rust instrument

Both hosts SHALL use the same Rust sampler with unmodified component libraries. No complete third-party synthesizer, source patch or runtime engine selection SHALL be required. The instrument MUST distinguish zone eligibility from the amplitude and timbre mappings applied to an eligible voice.

#### Scenario: Authored velocity response

- **WHEN** a zone replaces the default velocity-to-attenuation mapping, including with amount zero
- **THEN** note selection still uses the played key and velocity, the local instrument replaces the matching default, and an additional preset contribution is summed once
- **AND** the renderer neither normalizes individual samples nor imposes another velocity multiplier

#### Scenario: Unsupported generator index

- **WHEN** a zone uses a reserved or unused generator as a parameter or modulation destination
- **THEN** the bank is rejected rather than silently losing that part of the instrument

#### Scenario: Atomic note and release

- **WHEN** simultaneous layers exceed the remaining voice limit or a read position is invalid
- **THEN** the renderer fails explicitly without committing a partial note or stealing an active layer
- **AND** valid voices retain their own positions, loop modes, modulation and release state until they end or receive an explicit cut

#### Scenario: Offline distribution verification

- **WHEN** a generated short performance is rendered through the installed WASM pair at unity and at host gain
- **THEN** each configured bank is tested without a real score, device, first listen or build-time analysis
- **AND** a timeout, missing output, non-finite sample, out-of-range protected sample or unexpected memory growth fails the check

### Requirement: Preserve authored level and suppress aliases

The renderer SHALL apply instrument and controller gain only, without a score or recording based correction. When downsampling it MUST band-limit before decimation, including integral strides, and keep the same kernel policy for both channels.

#### Scenario: An octave transposition

- **WHEN** a 48 kHz sample containing a 6 kHz and an 18 kHz probe is read at double speed
- **THEN** relative to direct decimation the wanted probe changes by less than 0.1 dB and the folded probe is suppressed by at least 40 dB, measured separately
- **AND** DC, seam continuity, original pitch mapping and authored velocity response are preserved

### Requirement: One bank for every part

The renderer SHALL resolve all melodic and percussion parts from the supplied bank alone, including after program changes or resets. It MUST prefer matching presets, resolve missing patches deterministically within that bank and report an unusable bank instead of substituting external content.

#### Scenario: A full arrangement with a single piano preset

- **WHEN** a multichannel song requests strings and drums from a piano-only bank
- **THEN** the piano preset serves all parts, including drums, without consulting any previous bank

#### Scenario: Bank with nonstandard presets

- **WHEN** a bank lacks the requested program, standard piano and drum kit but has a playable preset
- **THEN** the renderer chooses a documented in-bank alternative independent of the bank's file name
- **AND** a bank with no usable presets fails explicitly

### Requirement: Preserve performance and sample detail

The renderer SHALL preserve MIDI timing, tempo, program, controller and expressive events, original sample rates, stereo mapping and velocity zones. It MUST use normalized windowed sinc interpolation across all banks and channels and retain envelopes, filtering, reverb and chorus without reducing quality under load.

#### Scenario: Resample without changing the stereo field

- **WHEN** pitched playback moves through a page or loop boundary
- **THEN** at unity and below, integer positions reproduce the source before gain and filtering, fractional positions preserve constant signals and read wrapped neighbors only at active or previously traversed loop edges
- **AND** both channels use the same kernel, with no bank-specific processing or added stereo widening

#### Scenario: Expressive fixture

- **WHEN** a fixture includes tempo changes, simultaneous notes, sustain and release, pitch bend, expression, pan, pressure, program changes and effects sends
- **THEN** their timing and audible or rendered effects match the score and supported bank mappings, allowing small timbral differences but not dropped events or flattened dynamics

#### Scenario: Release only the intended voices

- **WHEN** Reset All Controllers clears sustain on one channel
- **THEN** its pedal-held notes enter release without cutting held keys or other channels
- **AND** All Sound Off silences that channel's voices even with the pedal down, unlike All Notes Off
- **AND** CC124–127 act like All Notes Off for voice release, including when a different key starts on the same frame

#### Scenario: Layered stereo piano

- **WHEN** notes across the supplied 48 kHz piano's range exercise all 16 velocity layers at native and transposed pitches
- **THEN** both sides of each selected pair and the original layer boundaries are preserved, with resampling only as required by pitch and output rate

#### Scenario: Optimized rendering preserves the reference

- **WHEN** identical fixtures are rendered through scalar and fixed-width SIMD builds at the same output rate
- **THEN** event order, sample selection, channel layout and frame count agree and numerical differences stay within the declared comparison tolerance
- **AND** neither path introduces non-finite output, clipped transitions or lost release tails

### Requirement: Bounded sample residency

The renderer SHALL decode at sample granularity with bounded predictive loading. It MUST protect sounding and releasing voices, keep decoded residency within a documented budget and avoid growing audio memory during real-time rendering. The budget covers decoded samples, not total process memory.

#### Scenario: Large single-preset bank

- **WHEN** a song uses only part of a preset larger than the decoded cache
- **THEN** playing the first passage does not require decoding the preset or song in full
- **AND** later demand can replace unused samples without cutting held or sustained notes

#### Scenario: Budget exhaustion

- **WHEN** upcoming samples cannot fit without evicting active voices
- **THEN** optional prefetch yields to playback
- **AND** if mandatory samples still cannot fit, the host receives a resource error and playback stops rather than silently losing notes, quality or stereo channels

### Requirement: Stereo continuity and diagnostics

The player SHALL supply only the final stereo mix to the device path, account for buffered audio in frames and expose per-session diagnostics for starvation, minimum queue depth and memory use. It MUST distinguish a real underrun from priming, intentional silence, pause, replacement and natural completion.

#### Scenario: A short scheduling delay

- **WHEN** the producer is delayed for less than the available queued audio during playback
- **THEN** output continues without skipped or duplicated frames and no underrun is counted

#### Scenario: Prepare samples while filling the reserve

- **WHEN** the worker has sent enough unconsumed blocks for a safety margin but the steady queue is not full
- **THEN** it interleaves bounded sample prediction with stereo rendering rather than waiting for every credit to be in flight
- **AND** it prioritizes rendering below that margin without changing sample quality, timing, polyphony, or the bounded startup target

#### Scenario: Several consecutive late deliveries

- **WHEN** the steady 48 kHz queue is full and 192 consecutive 1024-frame deliveries are spaced 32 ms apart
- **THEN** the accumulated deficit MUST be absorbed without missing, repeating or skipping frames
- **AND** startup MUST NOT wait for the entire steady reserve

#### Scenario: Exhausted queue

- **WHEN** a producer delay exhausts the queue before the end of a playing song
- **THEN** the missing output is zero-filled, starvation and missing frames are reported, and recovery continues from the next unconsumed musical frame without replaying stale audio after a new prime or a complete short remainder, not upon the first late block

#### Scenario: Seek during starvation

- **WHEN** the listener changes position before the queue has recovered
- **THEN** the played cursor held during the gap, but missing output continued to accumulate, including the last partial reporting interval
- **AND** subsequent seeks retain those counts exactly once; a new song starts with fresh counters
