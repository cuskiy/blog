# Input checks

## Score timing (2026-12-12)

`cd player && cargo test --locked -p midi-render -- --nocapture` passed five timeline tests including all 49 unchanged inputs, 254480 MIDI dispatches at 48000 Hz. Strict-only first run rejected canon.mid (unity and center SysEx) and three.mid (77 over-range velocities); see the [bounded interpretation](../design.md). The compatibility test also rejects damaged keys, unrelated controllers and out-of-range statuses. No MIDI was edited.

SMF types 0 and 1, 1–256 tracks, 8 MiB, 500000 events including metadata, four hours. Require end-of-track. Metrical or SMPTE timing, including 30000/1001. One integer numerator retains fractional time across tempo changes; dispatch at floor(frame), preserving score order for ties. Tests cover ticks mapping to 63, 64 and 65 frames, 100000 ticks with a tempo change at 12345, both 44100 and 48000 Hz, drop-frame timing, running status, velocity zero, truncation, excessive size/count and invalid tempo.

Send all seven MIDI channel message classes and GM/GM2, GS and XG reset messages. Recognize the unity and centered device controls above. Non-performance metadata contributes its delta but not an audio command.

## SF3 indexing, decoding and selection (2026-12-12)

The independent fixture is S. Christian Collins' GeneralUser GS 2.0.3 BETA (embedded License v2.0 permits use in software). Extracted privately from the reference revision with git show REV:static/soundfont/GeneralUserGS.sf3; SHA-256 6a3e362d2737a8d6b1e4edf2a301c66db7b9dba8e42bca26fb913f32c6d6d0f1. Not a published site asset. Set TEST_SF3 to its absolute path and run `cargo test --locked --release -p midi-render -- --include-ignored --nocapture` in player.

| File        | Playable presets | Streams | Native frames | Max temporary bytes |
| ----------- | ---------------: | ------: | ------------: | ------------------: |
| GeneralUser |              287 |     920 |      16004511 |              251231 |
| MuseScore   |              309 |    1246 |     107659232 |              247515 |
| Salamander  |                1 |     960 |     633151420 |              224456 |

Indexing walks bounded RIFF and Ogg headers without constructing a decoder. Handle empty Polyphone terminal names by row position. MuseScore uses zero link fields even on hard-panned halves; use the instrument's numeric sample IDs, not names or implicit pair synthesis. The independent file's unlooped Orchestra Hit-2xt has a nominal exclusive end one past the granule. Keep the header and bound playback by PCM length. Reject ranges beyond that convention. Tests include broken signatures, offsets, tables, missing usable presets and malformed streams.

The [decoder measurements](decoder.txt) cover separate one-stream-at-a-time native release decoding of every stream. A temporary System allocator wrapper counted peak live requested bytes above the post-Vec-reservation baseline during decoder open, decode and drop. These figures exclude allocator overhead, compressed input and PCM reservation and are not WASM page counts. Row fields: file, numeric ID, Hz, loop range, sample type, frames, absolute peak, largest absolute difference and RMS error. The comparison used the previous decoder (stb-vorbis 0.0.7) on 13 raw spans. Length, rate, loop metadata and channel identity agreed. Max sample error 4.77e-7, max RMS 7.39e-8. Preserve float overshoot, not i16 saturation. On short single-audio-page streams (e.g. GeneralUser 33), trailing encoder padding spans packets; trim to the final granule, bound padding by one long block, and require the final granule and output length to agree.

The single-bank note plan resolves programs once in stable event order. The selection fixture checks a real kit and missing kit, delayed application of CC0 until program change, bank-zero fallback, reset, all-piano drums and a modified single-preset bank with only bank 7/program 23 while the full bank remains live. Only the indexed bank supplies preset references.
