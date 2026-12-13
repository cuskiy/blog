# Local cutover gate

**Open.** This record does not grant listening or delivery acceptance.
The cutover decision belongs after the complete real-time results,
not after a successful build or unpaced render.

[R2 preflight](r2.md) and [output lifetime](residency.md) supersede
the original transport, output lifetime and packaging evidence.
The original candidate **failed twice**. See [diagnosis, historical
records and controlled reproductions](diagnosis.md). The rest of this
section is a baseline, not evidence for any later executable.

## Inputs and candidate

- [Working-tree reference](baseline.md), [ordered playlist](tracks.json),
  [media digests](media) and [site comparison](site-delta.txt).
  The reference is the working tree before the migration, not a reset to HEAD.
- [Candidate release B](site-manifest.txt), [WASM imports](imports.txt)
  and [runtime identity used by browser tests](runtime-pinned.txt).
  The five executable files match, even though the source and notices
  in the early test distribution predate packaging changes.
- [Standalone page and failure tests](browser.md), [blog integration,
  offline updates and relinking](host.md), [UI and layout](layout.md).
  [Offline playback starts](offline-starts.txt) cover all 98 combinations
  after restart with the server off. They are not full-length runs.
- [Media validation](inputs.md), [rendering and adaptation](rendering.md),
  [score, recordings, levels and SIMD](fidelity.md) and [full stereo
  output](pcm.md). In particular, the candidate is quieter at unity,
  honors written rests, plays missing percussion on the selected piano
  and can remain in a very quiet release after the last score event.
  Matched review files are in the local player/target/accept/listening
  directory, not in the published site.
- [Resource measurements](budget.md) exclude the 256 MiB option. The
  selected 512 MiB budget is decoded PCM, not a whole-process limit.
  [Continuity investigation](continuity.md) includes long foreground and
  hidden playback, replacement, teardown and an unforced failure.

## Outstanding decision

All [three paired repeats](paired.txt) passed including frame, layer
and continuity checks, but the [first concurrent trial](matrix-first.txt)
and the second complete run both failed. Require a new full run of the [browser protocol](method.md)
with no reused rows, an initially empty results file and an independent
Firefox profile. The complete trial must have 98 distinct successful
natural ends with zero unforced gaps and match the full PCM reference.
Do not remove the old dependencies while the matrix gate is open.
