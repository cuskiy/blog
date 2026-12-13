# Spec Delta

## Purpose

Use the public MIDI player in the blog without making the player responsible for the site's catalog, listener experience, downloads or offline releases.

## ADDED Requirements

### Requirement: Host-defined choices

The music room SHALL use only the public player interface. One host catalog MUST drive bank publication, labels, descriptions, credits, default selection and asset identities. The host MUST preserve the supplied MIDI bytes, titles and order independently of bank selection.

#### Scenario: Different site catalog

- **WHEN** a site owner adds an unrelated supported SF3 or replaces the example catalog with a single different bank, its metadata and credits
- **THEN** the rebuilt site offers exactly the configured choices for the entire playlist without editing the player or MIDI bytes, with any references to removed bank IDs updated in the playlist
- **AND** removed names, descriptions, downloads and selection keys do not appear as available choices

#### Scenario: Invalid configuration

- **WHEN** a declared bank file or required attribution is missing, identifiers collide or the default is not an available choice
- **THEN** publication fails with a diagnostic identifying the configuration problem

### Requirement: Explicit selection and retry

The host SHALL restore the last successful automatic or still-configured manual choice, otherwise the catalog default without fetching a bank on page open. A listener's selection MUST apply to the whole playlist and remain available for retry even when preparation fails.

#### Scenario: First open and successful selection

- **WHEN** the current blog opens without a usable preference
- **THEN** Automatic is selected and no SF3 is requested until a bank or song is activated
- **AND** once the listener successfully prepares another bank, a later open restores that choice when storage is available

#### Scenario: Switching on a slow connection

- **WHEN** a listener selects another bank while a song is playing or paused
- **THEN** the old session stops before download or cache lookup and the selected button shows preparation or in-button percentage and progress
- **AND** on success the same song restarts if playing or remains paused at the start if paused

#### Scenario: Choose a different song during bank download

- **WHEN** the listener changes tracks while the newly selected bank is still loading
- **THEN** the host reuses that bank acquisition and plays only the latest requested song from its beginning
- **AND** the previously retained song cannot briefly restart when the bank becomes available

#### Scenario: Failed and superseded requests

- **WHEN** successive clicks supersede a loading bank or song and the latest bank fails
- **THEN** only the latest selection shows retry, stale responses cannot play or overwrite progress, and no previous bank resumes
- **AND** refreshing restores the last successful selection, not the failed attempt

### Requirement: Curated automatic selection

The host SHALL describe each supplied bank separately and offer automatic selection based only on the explicit bank ID for each file in the host playlist. Missing or unknown recommendations MUST fail publication. A manual choice overrides the playlist; automatic selection never mixes banks.

#### Scenario: Use the recommendation

- **WHEN** the listener selects automatic without a track
- **THEN** no bank is requested until a track is selected
- **AND** a successful preparation remembers automatic, not the resolved bank

#### Scenario: Change songs or return to automatic

- **WHEN** a song is selected or advanced under automatic selection, or automatic is selected with a current song
- **THEN** the host uses that file's recommendation, indicates the actual bank and keeps the current intent
- **AND** it reuses an unchanged bank or stops the old one before looking up the new one

### Requirement: Page-local listening controls

The host SHALL provide a compact control area with a 0–100% volume slider starting at full scale (9 times unity before peak protection) and three mutually exclusive completion modes. Neither control SHALL create a stored preference.

#### Scenario: Adjust volume

- **WHEN** the listener moves the slider before or during playback
- **THEN** the visible and accessible readings agree, 100% plays the protected 9× render, 50% halves that mix, 0% mutes without pausing and the target survives track and bank changes on this page

#### Scenario: Finish a track

- **WHEN** the active song ends naturally
- **THEN** the default mode stops, repeat restarts that song, and sequential play starts the next listed song or stops at the last one
- **AND** changing mode, pausing, cancellation, replacement and failure never count as natural completion

### Requirement: Direct playback controls

The host SHALL present the full name and available description inside each always-visible bank button, with automatic selection first when available. Display order MUST NOT change the restored or default choice. It MUST distinguish hover, press, selection and focus, and give each SVG control a text alternative.

#### Scenario: Use the transport

- **WHEN** a listener plays, pauses, resumes or changes songs with the transport
- **THEN** it uses the same selection as the playlist, shows the title and state, and offers volume and all three modes in a closed-by-default keyboard-accessible popover
- **AND** play starts the first song when none is selected; previous and next follow playlist order, are disabled at their respective boundaries and never wrap
- **AND** download and retry remain on the chosen card and automatic selection still names the resolved bank

### Requirement: Track credits and progress

A title SHALL be literal and the artist an independent optional field. The player MUST expose a compact labeled native range directly below the transport buttons, played and rendered positions, current time and duration. Loading, full-track rendering, seeking, failure and retry MUST be distinguishable. The timeline MUST stay disabled until the complete performance is available. No loudness correction control or track analysis SHALL be used.

#### Scenario: A title contains punctuation but no artist

- **WHEN** a title contains " - " and the record has no artist
- **THEN** the complete title appears as one title, with no invented credit

#### Scenario: Preview then seek

- **WHEN** a user drags the range or adjusts it with the keyboard
- **THEN** input previews a time, only commitment issues a seek and stale updates do not override the preview
- **AND** a seek uses retained audio, preserves pause intent and never triggers a playlist advance

#### Scenario: Wait for the complete track

- **WHEN** a song is rendering
- **THEN** the page shows progress independently of bank download, keeps the played cursor at zero and permits replacement
- **AND** an excessive score or tail reports the audio size limit, not a network error, and never starts a partial performance

#### Scenario: Retarget while waiting

- **WHEN** a pause, resume or seek supersedes an in-flight transport command
- **THEN** the latest intent controls playback without a spurious retry or reloading the bank
- **AND** the played fill and rendered portion remain distinguishable in both colour schemes

#### Scenario: Focus a slider

- **WHEN** the listener tabs to playback position or volume
- **THEN** the corresponding time or percentage is underlined rather than outlining the slider in either colour scheme; forced colours retain native focus

### Requirement: Preserve the music page experience

The host SHALL place the player before the bank choices and present the playlist as a single numbered column. A separate artist credit MUST be able to wrap below the title. The host SHALL preserve accessible controls, status feedback, motion preferences, playback actions and the no-script explanation.

#### Scenario: Keyboard playback

- **WHEN** a listener activates a track by keyboard, activates it again and then selects another track
- **THEN** the page plays, pauses and starts the new track with visible focus, accurate selection and busy states, and motion only when allowed

#### Scenario: Controls are not ready

- **WHEN** the script has not installed handlers or scripts are disabled
- **THEN** controls do not falsely appear actionable and the playlist remains readable with preparation feedback or a no-script explanation

### Requirement: Verified offline playback

The host SHALL verify complete bank downloads by size and content digest before reuse or storage, share concurrent requests and reuse verified legacy copies. It MUST store banks independently of the page release and make every listed track playable offline after a successful release install and bank save.

#### Scenario: Refresh offline

- **WHEN** the listener refreshes offline after a successful install and saves of both example banks
- **THEN** either bank can play previously unplayed tracks without fetching any missing engine or song asset

#### Scenario: Interrupted or corrupt transfer

- **WHEN** simultaneous requests target the same uncached bank and the transfer is partial or invalid
- **THEN** the host avoids concurrent duplicate downloads, stores no invalid copy and offers a fresh retry

#### Scenario: Storage is unavailable

- **WHEN** the listener's bank preference or a verified bank cannot be saved
- **THEN** playback remains possible and the listener is warned which preference or bank was not saved

#### Scenario: Background offline preparation is unavailable

- **WHEN** the browser lacks service worker support or background registration or installation fails on page open
- **THEN** the host shows no offline warning or refresh prompt and keeps online playback available

### Requirement: Coherent updates

The host SHALL prepare a complete matching page, audio runtime and MIDI release before replacing a working offline release. Updates MUST take effect on a subsequent open or refresh, not interrupt an active page, and preserve unchanged banks.

#### Scenario: Partial publication or new player build

- **WHEN** a new version is staged while the old page is playing
- **THEN** an incomplete release never replaces the last working offline copy and the open page can still obtain its own lazy assets
- **AND** the next open after successful preparation can use the new version without re-downloading unchanged banks

#### Scenario: Change only one bank

- **WHEN** content changes at one configured bank path
- **THEN** only that content requires a fresh verified copy on demand and the old copy is not removed before its replacement is safely stored
