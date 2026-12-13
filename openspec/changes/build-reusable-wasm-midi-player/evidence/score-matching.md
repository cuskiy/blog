# 5G — score matching, single verification round

2026-12-13, Linux aarch64, Firefox 161.0.1. Results below describe the one build tested, **not** the two subsequent markup and CSS edits. This is not a cutover or listening report.

## Build and preview

Strict OpenSpec validation and Nix evaluation passed. The default package was the site; the preview used that site. The recursive build graphs contained 772 derivations for the site and 773 for the preview, with no FFmpeg or measurement derivation. Pages selects the same site after its checks. The former 50 tracks × 2 banks rendering path and measurement export are gone, not deferred. This was not a cold-build timing comparison.

One `nix build` requested `.#code`, `.#preview`, `.#site`, `.#checks.aarch64-linux.preview` and `.#checks.aarch64-linux.site` with `--keep-going --no-update-lock-file`. Strict web, Rust and Nix checks passed, as did the site and preview builds and the preview script check. Firefox used the preview serving `/nix/store/ghwmjvqvlxc4y5zg1xng525xxq5gaxbn-blog-site-0.1.0`.

**Combined command failed.** The installed-site check reported `css: no rule` for `icon-note`, `icon-previous`, `icon-next`, `icon-stop`, `icon-repeat`, `icon-sequence`, `icon-balance`, `icon-volume` and the template token `icon-${name}`. The subsequent player directory comparison did not run. The template emitted a class for every SVG although only three variants need distinct rules. After the round, markup and selectors switched to one `data-music-icon` attribute. The verifier was not changed. No rebuild or recheck.

## Controls without playback

Firefox BiDi, separate headless profiles, 1280 × 880 and 320 × 880 CSS pixels, device scale 1, light and dark. In all four cases the native range started at 100%, matching was on, and the switch toggled off and back on. No horizontal overflow or offscreen controls. Minimum target dimension was 36 px wide-screen and 28.8 px narrow-screen. Fill heights were 26.4 and 19.2 px. Contrast of fill against track was 4.31:1 light and 3.58:1 dark; percentage against page was 11.73:1 and 8.49:1. The sketch was lighter than controls in light mode and darker in dark mode.

Left moved to 99%, Home to zero with no fill, dragging to 62% (wide) or 63% (narrow) synchronized the fill, visible percentage and accessible value, and End restored 100%.

**Focus assertion failed in all four cases.** Tab made the range the active element but the wrapper's computed outline style was `none`. Document focus was not recorded, so a headless focus issue is possible but not established. After the round the wrapper switched from `:has(input:focus)` to `:focus-within`. Visible focus still needs confirmation in a foreground tab with `document.hasFocus()` true. No retry.

## One playback sample

`timeout --signal=KILL 10s node sample.mjs music` included browser startup, navigation, one trusted click, bank and MIDI loading, parsing, score planning, output and pause. The process exited successfully; its final observation was at 6.261 s. Firefox used mock cubeb, muted device output and an analyser branch at the worklet output, not a listener or a physical device.

- `faded-bk.mid` (386,970 bytes), MuseScore, stereo 48 kHz, 152 transport blocks. One start, no errors. Times below are relative to the click.
- MIDI submitted at 501 ms. The worklet connection carried score gain 0.5, matching on and volume 1 at 538 ms. The worker-ready observer recorded the same gain at 539 ms. This interval includes message delivery and setup, not just parsing. The sink acknowledged binding at 553 ms, playback at 647 ms, and the analyser first observed nonzero signal at 674 ms.
- The score hit the lower bound. With the blog's 3× setting the requested gain was 1.5× before stereo peak protection, about 6.02 dB below matching off. This is a gain calculation, not a loudness measurement.
- Pause acknowledged at 5,186 ms. 217,600 frames played (4.53 s), minimum queue 30,720 frames (640 ms), zero underruns and zero missing frames. Longest reported render and prediction calls were 56 and 11 ms. Peak decoded and pinned bytes were 36,306,944 and 25,034,752.

No other audio test, library sweep, whole-song measurement or listening assessment. The sample cannot establish sustained performance, the cause of the [earlier stalls](diagnosis.md), or perceived balance across songs or banks. Cuskiy retains listening and acceptance.
