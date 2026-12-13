# Spec Delta

## Purpose

Let a web page play its own MIDI with interchangeable SF3 files through a typed JavaScript interface, without depending on this site's content or infrastructure.

## ADDED Requirements

### Requirement: Independent browser integration

The player SHALL expose a self-hostable JavaScript module and matching type declarations. It MUST accept caller-provided SF3 and MIDI bytes and manage audio output without requiring a blog, a media URL, a service worker, a bank registry or cross-origin isolation.

#### Scenario: A different site plays its first song

- **WHEN** a secure static page in Firefox 161+ serves the module and companion assets under a different base path and supplies valid local buffers in response to a user gesture
- **THEN** it can hear the song without providing audio plumbing, installing a package or requesting any blog media

#### Scenario: Start in one call

- **WHEN** a host creates a player with `createPlayer()` and calls `await player.play({ soundFont: sf3, midi })` from a trusted gesture with both buffers ready
- **THEN** the player activates audio, prepares the pair and starts the song at zero without separate setup calls
- **AND** the promise resolves on playback start, not at song end

#### Scenario: Media arrives after the gesture

- **WHEN** the host calls `activate()` in a trusted handler and obtains the buffers asynchronously
- **THEN** activation alone does not fetch media or start a song
- **AND** the host can later submit the pair through the same play call using the unlocked context

#### Scenario: Add and replace unrelated banks

- **WHEN** the host adds a third supported SF3 to its own choices and later replaces all choices with a different SF3
- **THEN** the same built player plays the original MIDI under each selection without a player rebuild, a name check or a MIDI edit

### Requirement: Reproducible distribution

The distribution SHALL include the exact corresponding sources, license notices and an offline Nix relink path. The blog and CI MUST use the same pinned inputs and player definition. Browser consumers MUST NOT require Nix.

#### Scenario: Install and preview one production release

- **WHEN** Nix builds the site using a read-only player package
- **THEN** installation MUST copy the staged tree without mutating the input or requiring deletion from the staging tree
- **AND** the installed tree MUST preserve staged content and contain no symlinks or Nix store references
- **AND** the default run command and the named preview app MUST serve this site, not an unrelated checkout build

#### Scenario: Separate production from development checks

- **WHEN** someone builds a production package or runs either preview entry
- **THEN** only syntax and required compilation, asset generation and packaging steps SHALL gate that path, including its transitive player dependencies
- **AND** valid but unformatted code MUST NOT prevent a build or preview
- **AND** malformed production syntax, missing required inputs and failed compilation MUST still fail

#### Scenario: Check the installed release before publishing

- **WHEN** CI runs the full flake checks
- **THEN** formatting, strict typing, lint, Rust and Node tests, the installed site audit, the example and the release checks MUST pass before publication
- **AND** CI MUST use the same site and player packages as local preview, not a separate test build

#### Scenario: Verify the source archive

- **WHEN** CI checks the release
- **THEN** it MUST unpack the shipped source archive, use its vendored dependencies to relink both WASM modules and compare each byte for byte with the release

#### Scenario: Replace a library offline

- **WHEN** a recipient has staged the documented Nix prerequisites and unpacked the source release
- **THEN** they can edit the included library and relink both modules without the blog, network, a private registry or original build scripts

### Requirement: Predictable byte ownership

The player SHALL take ownership of an accepted transferable SF3 ArrayBuffer and snapshot the caller's MIDI bytes without detaching the MIDI buffer. It MUST distinguish submission failure from a later activation, parsing or rendering failure.

#### Scenario: Submit a pair

- **WHEN** a host supplies distinct valid SF3 and MIDI buffers
- **THEN** the SF3 buffer is detached at submission before asynchronous preparation, and the MIDI buffer remains usable
- **AND** changing the caller's MIDI bytes afterwards does not affect playback or bank replacement

#### Scenario: Reject before submission

- **WHEN** an input is empty, detached, shared, out of bounds or aliased with the other input, the bank cannot transfer, or the player is disposed
- **THEN** the player rejects the call without taking usable bytes or replacing the current session

#### Scenario: Retry after submission

- **WHEN** a submitted pair fails activation or media parsing
- **THEN** the host receives a failure identifying the cause, retains its MIDI and can submit a fresh SF3 with that MIDI after correcting the cause
- **AND** retrying only a bad song with a valid prepared bank does not require resubmitting the bank

### Requirement: Transport and completion

The player SHALL expose activation, bank loading and clearing, song loading, play, pause, resume, natural completion and disposal. It MUST report state changes and settle each operation on success, cancellation or failure. Playback MUST require both media inputs.

#### Scenario: Pause, resume and replay

- **WHEN** a song is paused and then resumed
- **THEN** it continues from the next unplayed frame without losing or repeating the queued passage
- **AND** natural completion is reported exactly once after the final output, and another play starts at the beginning

#### Scenario: Pause within the final reserve

- **WHEN** the producer has finished and a pause reaches the sink before its last queued frame plays
- **THEN** the sink MUST stop consuming without draining, preserve the unplayed tail and acknowledge pause independently of the producer
- **AND** resuming MUST consume that tail exactly once and report one natural end

#### Scenario: Change the song only

- **WHEN** the caller loads another MIDI using the current bank
- **THEN** the previous audio and effects stop, the new song is ready at the beginning without automatic playback, and no new SF3 bytes are required

#### Scenario: Activation is denied

- **WHEN** the browser refuses audio activation or play is requested without both media inputs
- **THEN** the caller receives an actionable failure rather than a playing state and can supply the missing prerequisite and retry

### Requirement: Bounded seeking and readiness

The player SHALL report the sample rate, score length, available rendered position and absolute played cursor. It MUST offer a finite, seconds-based seek within the score. Unplayed credits, recent raw stereo history and decoder lookahead MUST have fixed limits independent of duration.

#### Scenario: Reposition inside or outside history

- **WHEN** a target falls inside recent PCM, ahead of the renderer, or before retained history
- **THEN** the next output starts at the requested frame with the same synthesis state as continuous rendering, including pedal, effects and controllers
- **AND** paused output stays silent, a newer selection cancels stale work, and reaching the score boundary does not truncate natural releases

#### Scenario: Change intent while seeking

- **WHEN** a disconnected seek is still rebuilding the sampler and the listener pauses
- **THEN** the pause is acknowledged without waiting for reconstruction, and the output stays silent
- **AND** another seek or song can supersede that work without waiting for the original target or discarding the prepared bank

#### Scenario: No more demand

- **WHEN** the stereo queue and prediction window are full or the user pauses
- **THEN** synthesis stops until consumption, resume or reposition creates new demand

### Requirement: Host-controlled output

The JavaScript API SHALL expose per-player master volume, defaulting to unity and accepting finite linear gains from 0 (mute) to 1 (unity). Both channels MUST follow one gain. A host MAY opt into protected output at creation with a finite multiplier from 1 through 64. The player MUST preserve boolean boost semantics and reject invalid multipliers before allocating audio resources. No public or internal score compensation SHALL remain.

#### Scenario: Enable extra headroom protection

- **WHEN** the host creates a player with `boost: true`
- **THEN** full volume doubles ordinary sample amplitudes and half volume reproduces the old unity level for in-range passages
- **AND** a peak on either side limits both channels together without delaying or omitting frames

#### Scenario: Numeric headroom

- **WHEN** the host requests `boost: 3` and adjusts volume on a passage below the peak ceiling
- **THEN** full volume requests 3×, half volume requests 1.5× and one third requests ordinary unity, without changing stereo balance or the normalized reading
- **AND** peaks on either side constrain both channels together as with boolean boost

#### Scenario: Adjust a running player

- **WHEN** a page sets the volume to 0.5 during playback
- **THEN** after a short smooth transition both channels have half the sample amplitude of the same passage at unity, without restarting, reloading or affecting another player
- **AND** the setting survives pause, song and bank changes until adjusted or disposed

#### Scenario: Mute and restore

- **WHEN** the host sets volume to zero
- **THEN** output becomes silent after the short gain ramp and stays silent while playback advances
- **AND** raising the volume restores the current passage

#### Scenario: Invalid volume

- **WHEN** a caller submits a non-finite, out-of-range or incorrectly typed value
- **THEN** the operation rejects without changing the volume or interrupting playback

### Requirement: Stop-first bank replacement

Clearing or replacing a bank SHALL immediately invalidate the previous session and silence its output before preparing another bank. The player MUST retain the current song and its play or pause intent, not its playback position, and MUST NOT revive the previous bank after a failure.

#### Scenario: Switch while playing

- **WHEN** the host clears the current bank before obtaining replacement bytes and then supplies a supported SF3
- **THEN** no old audio plays during the wait and the current MIDI starts at frame zero under the new bank when ready

#### Scenario: Replace directly while paused

- **WHEN** a paused player receives new bank bytes without an explicit clear
- **THEN** it releases the old session and prepares the same MIDI paused at the beginning under the new bank

#### Scenario: Failed replacement and retry

- **WHEN** the replacement fails to load
- **THEN** playback remains stopped, failure is observable, and submitting a valid replacement again restores the retained song and intent
- **AND** loading a bank without a current song never starts playback

### Requirement: Cancellation and resource lifetime

The player SHALL cancel superseded work, ignore obsolete results and surface active failures. Disposal MUST be idempotent, silence output immediately, release all player-owned resources and prevent subsequent use.

#### Scenario: Reuse an output across selections

- **WHEN** the host repeatedly switches songs and banks on one player
- **THEN** the number of live output contexts, processors and rings MUST stay bounded independently of the number of selections
- **AND** each replacement MUST disconnect before lookup and reset the output before the next song can be heard
- **AND** clearing with `forgetMidi: true` MUST discard both the song and intent, allowing the host to select the latest song without restarting the old one

#### Scenario: Out-of-order replies

- **WHEN** pending bank or song loads are superseded by newer selections and their replies arrive late
- **THEN** cancelled promises reject with cancellation distinct from failure and only the latest compatible request can change state, report completion or emit audio

#### Scenario: Lost audio service

- **WHEN** preparation stops responding or audio processing fails during playback
- **THEN** a bounded preparation timeout or processor error stops the affected session, settles pending work and notifies the caller how to retry

#### Scenario: Dispose during a load

- **WHEN** the caller disposes twice while preparing media
- **THEN** pending operations are cancelled, no late notifications or audio escape, and both calls settle after the same cleanup with no retained audio resources
