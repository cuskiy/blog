# Progress

2026-12-13 — [Section 8](tasks.md#8-interactive-transport-and-fidelity) complete. [Controlled baseline, bank comparison and final report](evidence/transport.md#after-c67a6d9504). Player directory `c67a6d9504` replaces `d1b342d790`. Keep MuseScore and Salamander. Section 7 and older listening instructions are historical.

Strict checks, tests, Nix install comparisons and source relink passed. Generated fixtures: both banks 0 gaps / 0 missing frames in the isolated Firefox load case (piano previously lost 5888 frames); three banks sample-exact on seek. The piano paid 577 ms more startup and 7.9% more warm CPU. Retested cancellation, seek during starvation, offline retry and keyboard focus. No physical device, real performance, sustained catalog run, lock screen, OS sleep, commit or deployment.

Follow-up after the verified 4.5× build: the room now requests 9× at 100%. Automatic comes first. The compact timeline sits under the buttons; keyboard focus marks the slider reading. Track 51 is Laur’s “PRAGMATISM -RESURRECTION-” (Salamander).

Local ARM64 Linux `nix flake check`, `nix build .#site` and actionlint passed. The Pages archive matched all 104 installed files, including 51 MIDI files with verified offline digests. Both SVGs moved unchanged; the avatar URL is stable. No hosted run or deployment. The revised gain and slider presentation have not been rechecked in a browser or by listening.

Follow-up after these checks: Automatic is now the default when no valid preference exists. A single bank still requires its own ID as the default. Updated the render and catalog tests; not rerun.

Next: restart `nix run -- 4000`, open <http://localhost:4000/music/> and start low in playback settings. At 50% the gain matches the previous 100%. Recheck slider focus and output before acceptance by Cuskiy.
