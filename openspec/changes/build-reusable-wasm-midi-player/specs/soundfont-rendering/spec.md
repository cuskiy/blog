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

- **WHEN** a generated short performance is rendered through the installed WASM module at unity and at host gain
- **THEN** each configured bank is tested without a real score, device, first listen or build-time analysis
- **AND** a timeout, missing output, non-finite sample, out-of-range protected sample or unexpected memory growth fails the check

### Requirement: Preserve authored level and suppress aliases

The synthesizer SHALL preserve instrument and controller gain before applying the host’s fixed boost and stereo protection, without a score or recording based correction. When downsampling it MUST band-limit before decimation, including integral strides, and keep the same kernel policy for both channels.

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

#### Scenario: Preserve quiet contributions in a dense mix

- **WHEN** equal and opposite samples surround a much quieter contribution to a stereo or effect channel
- **THEN** voices accumulate in double precision before conversion to the output format, preserving the residual without normalizing the mix

#### Scenario: Focused effects without changing the direct signal

- **WHEN** a passage has no effect input or pending returns
- **THEN** the direct stereo mix remains unchanged and the renderer skips inactive delay taps and reverb processing
- **AND** optimization of rate conversion and envelopes preserves pitch changes and modulation routes activated after note onset

#### Scenario: Natural stereo returns

- **WHEN** the bank or score sends audio to chorus or reverb
- **THEN** only the returns narrow, the chorus uses normalized fractional delay interpolation, and pending echoes and releases survive gaps in the sends
- **AND** a system reset clears both returns

#### Scenario: Expressive fixture

- **WHEN** a fixture includes tempo changes, simultaneous notes, sustain and release, pitch bend, expression, pan, pressure, program changes and effects sends
- **THEN** their timing and audible or rendered effects match the score and supported bank mappings, allowing small timbral differences but not dropped events or flattened dynamics

#### Scenario: Release only the intended voices

- **WHEN** Reset All Controllers clears sustain on one channel
- **THEN** its pedal-held notes enter release without cutting held keys or other channels
- **AND** All Sound Off silences that channel's voices even with the pedal down, unlike All Notes Off
- **AND** CC124–127 act like All Notes Off for voice release, including when a different key starts on the same frame

#### Scenario: Repeated keys

- **WHEN** multiple Note Ons overlap on the same channel and key
- **THEN** each Note Off, including a zero-velocity Note On, releases the oldest unmatched strike as one group, subject to sustain and sostenuto
- **AND** silent or expired strikes still consume their own Note Off, and key pressure cannot retime modulation on other keys
- **AND** channel-wide releases clear pending strikes on that channel only; controller reset alone preserves held keys

#### Scenario: Channel pitch and reset

- **WHEN** a channel sets bend sensitivity, fine tuning or coarse tuning with MIDI RPN 0–2
- **THEN** absolute and relative changes affect sounding and subsequent notes without reselecting sample layers or restarting envelopes
- **AND** null or non-registered selection cannot edit them; CC121 clears selection, pressure, pedals and bend position but preserves registered values, mix, sound and effect controls
- **AND** system reset restores initial tuning and clears all strikes

#### Scenario: Layered stereo piano

- **WHEN** notes across the supplied 48 kHz piano's range exercise all 16 velocity layers at native and transposed pitches
- **THEN** both sides of each selected pair and the original layer boundaries are preserved, with resampling only as required by pitch and output rate

#### Scenario: Optimized rendering preserves the reference

- **WHEN** identical fixtures are rendered through scalar and fixed-width SIMD builds at the same output rate
- **THEN** event order, sample selection, channel layout and frame count agree and numerical differences stay within the declared comparison tolerance
- **AND** neither path introduces non-finite output, clipped transitions or lost release tails

### Requirement: Bounded sample residency

The renderer SHALL decode at sample granularity with bounded predictive loading. It MUST protect sounding and releasing voices, keep decoded residency within a documented budget and avoid growing audio memory during synthesis. The budget covers decoded samples, not total process memory.

#### Scenario: Large single-preset bank

- **WHEN** a song uses only part of a preset larger than the decoded cache
- **THEN** rendering the first passage does not require decoding the entire preset
- **AND** later demand can replace unused samples without cutting held or sustained notes

#### Scenario: Budget exhaustion

- **WHEN** upcoming samples cannot fit without evicting active voices
- **THEN** optional prefetch yields to mandatory decoding
- **AND** if mandatory samples still cannot fit, the host receives a resource error and playback stops rather than silently losing notes, quality or stereo channels

### Requirement: Whole-performance output

The renderer SHALL emit contiguous stereo float samples at the device rate, including the valid part of the last block, and report progress and renderer resource usage. Only the complete result SHALL be playable. Diagnostics MUST NOT simulate unobserved device or queue counters.

#### Scenario: Protected peak at a block boundary

- **WHEN** host boost is enabled and a peak occurs at the start of a block
- **THEN** the preceding window anticipates it, both channels obey the same 0.98 sample ceiling and padding never affects the envelope
- **AND** the manual volume scales the protected result without changing the stored samples

#### Scenario: Output exceeds capacity

- **WHEN** the score alone or the cumulative rendered frames including tails exceed 33554432 stereo frames
- **THEN** preparation fails explicitly and drops the partial result without lowering the rate, cutting releases or streaming instead
