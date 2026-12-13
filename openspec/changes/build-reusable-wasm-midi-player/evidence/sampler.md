# Independent sampler — offline verification

2026-12-13, aarch64 Linux, Rust/Cargo 1.100.1, Node 24.22.2. [Acceptance criteria](../design.md#migration-plan) for 7.4–7.5. No real song, browser audio, device, real-time trial or listening verdict. Previous engine trials are not evidence for this build.

## Release identity

The default preview wrapper serves `/nix/store/n4r0gx10xax70f05f3c7i8k16fcwr1i4-blog-site-0.1.0`, not checkout output. The music binding, source links and service worker point to `/assets/player/d1b342d790/`. Its directory and the example's `web/` each matched the standalone package recursively. All ten hashes passed. Both modules rebuilt byte-for-byte from the packaged sources; the renderer, sink and Cargo lock matched the checkout.

```text
SHA-256                                                           file
d1b342d7904b47c1c7f491ad999d304d87bd055066788aa08e4dc1ee8bc767d4  SHA256SUMS
7c179dc089be2b30e52955a21232cdfb5e1e670aac1f9baad55ef2e079225831  midi_render.wasm (303190 bytes)
cb2e90d10ee4ecc1298cc52b6e3ce68154ad19d9ff356663d2c54cfed01b39d0  midi_sink.wasm (24007 bytes)
b59909c08a4e21098e88471705aad67915c80658c34c9483b4c7385e74545d49  source.tar.gz
eb21306b75c104bbfbc1219f5b7683bc7b7b46515ac615a19b653a24355e3823  scalar midi_render.wasm
e2f250fc75b1f75aa0e6c69df6a9052ddbe1c1a785d4ae13c9d14f83134099a2  scalar midi_sink.wasm
5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3  MuseScore_General.sf3
d914f8327993d23c22786862a556c666ca7d2e5451d288b29901332df8860539  SalamanderGrandPiano.sf3
```

The site, example and standalone package had no Nix store references. Both pairs have zero WASM imports. V8 disassembly showed fixed SIMD instructions in both release modules and none in the scalar pair; no atomics or relaxed SIMD were observed. The scalar build is an offline reference only, not a fallback.

The [dependency inventory](../../../../player/DEPENDENCIES.md) matches the frozen browser graph: renderer → midly, soundfont, lewton, biquad, freeverb; sink → dasp_sample. Source, locks, build definitions, installed JS, local npm tree and released dependency graph no longer contain a legacy synthesizer or its adapter. The two extraneous SpessaSynth installs and their orphan dependencies were removed locally. The Salamander conversion credit and the upstream repository and specification links in the unmodified soundfont metadata crate are provenance, not synthesizer code.

## Checks and corrections

- Passed native and WASM compilation, rustfmt, Clippy with warnings denied, strict TypeScript, ESLint, Stylelint, Prettier, nixfmt, preview shell check, Node tests, example check, installed output check (13 pages, 103 files) and source relink. The initial x86-64 check request did not run on this ARM host; the final checks used the native system. No claim about another host.
- Nix passed 25 renderer tests and 8 sink tests. The extra bank index test is opt-in. Running the renderer with `--include-ignored` and a temporary GeneralUser GS fixture from Git object `dac1172b48b5170b17f388f08f94ad75dee2be0b:static/soundfont/GeneralUserGS.sf3` passed 26/26 (920 streams, 287 presets). This tests indexing, not a third configured bank or a performance.
- Corrected a redundant condition flagged by ESLint, Rust formatting and a test that confused a missing instrument reference with an empty playable range. Separate regression tests first exposed a silently accepted reserved modulator destination and stale held-key power after channel mode changes (gain 1.3749814 instead of 1.5734088). Both failed before the fixes and passed after. The A/B below uses the rebuilt modules.
- Controlled tests covered exact events at frames 63/64/65, stereo layer selection over keys 21–108 and velocities 1–127, all 16 reference layer boundaries, velocity ratios within 0.1% for default, replacement, zero and additive routes, pitch, pressure, pedals, channel modes, pan, filtering, sends, release and held-loop exit. Octave, fractional interpolation, page and loop comparisons stayed below 1e-6 absolute error. Tests also exercised invalid windows, simultaneous voice capacity, pin rollback, eviction, partial decoder cancellation, gain ramps, linked peaks and actual missing-frame accounting.

## Offline output

The [opt-in runner](../../../../scripts/sampler/offline.ts) iterated the host catalog. Each render had its own 10 s wall deadline (SIGKILL). It generated a type-0 score: program 0, key 60 at velocities 32, 64, 96 and 120, then a pedaled four-note chord, All Notes Off and pedal release. Each child ran the actual renderer and sink for 196608 stereo frames at 48 kHz (4.096 s), with 1024-frame packets and 128-frame pulls. No file playback or audio API. Off means the blog's full 3× setting without matching, not the standalone 1× setting. On adds the score gain 1.559317112 (about +3.86 dB). Both modes retain the linked sample ceiling.

**All eight renders passed.** The maximum absolute scalar/SIMD difference was 0 in all four comparisons. Neither bank reached the ceiling; maximum error against unmatched PCM times score gain was 1.86e-9 or less for MuseScore and 1.89e-8 or less for Salamander (limit 1e-5). Every channel had energy and crossed 1e-8 within 64 frames (limit 24000). No non-finite sample, protected magnitude above 0.98001, gap, missing frame, leftover packet or linear memory growth after preparation.

Raw peak is before the sink. Output peak and sum of squared samples per channel are after it. Onsets are zero-based frames. Peak decoded and pinned counts include page slack. The 512 MiB budget is for decoded storage, not total memory. The last column is allocated WASM linear memory in bytes, not resident memory.

```text
bank  matching  onset L/R  raw peak  output peak  energy L  energy R  decoded B  pinned B  renderer/sink B
musescore  off  63/56  0.0053960513  0.016188154  0.84536417  0.61793377  17563648  17563648  602603520/2424832
musescore  on  59/55  0.0053960513  0.025242465  2.0554775  1.5024873  17563648  17563648  602603520/2424832
salamander  off  56/56  0.049540404  0.14862122  24.856529  57.030143  47710208  36175872  656474112/2424832
salamander  on  56/55  0.049540404  0.23174760  60.437900  138.66707  47710208  36175872  656474112/2424832
```

Segment index starts at zero. Each row covers 24000 frames except the last (4608). Values are linear full-scale units. Both builds gave the same measurements.

```text
#  RMS L  peak L  RMS R  peak R
musescore  matching off
0  3.0431575e-4  1.1068829e-3  3.0308923e-4  1.1217081e-3
1  8.1255678e-4  3.1738863e-3  7.8716563e-4  2.9202979e-3
2  2.2039409e-3  8.6914226e-3  2.1123641e-3  7.8864284e-3
3  3.4394689e-3  1.3692697e-2  2.8736936e-3  1.2015099e-2
4  3.9671318e-3  1.6188154e-2  3.3892785e-3  1.4025509e-2
5  1.4089625e-3  5.1961895e-3  8.9768233e-4  3.7594084e-3
6  2.4502779e-4  2.3463115e-3  1.5002777e-4  1.2274839e-3
7  3.9956274e-7  2.8189515e-6  2.5780247e-7  2.0825446e-6
8  0.0000000e+0  0.0000000e+0  0.0000000e+0  0.0000000e+0

musescore  matching on
0  4.7452475e-4  1.7259814e-3  4.7261222e-4  1.7490987e-3
1  1.2670337e-3  4.9490952e-3  1.2274408e-3  4.5536705e-3
2  3.4366428e-3  1.3552684e-2  3.2938454e-3  1.2297443e-2
3  5.3632227e-3  2.1351255e-2  4.4809997e-3  1.8735349e-2
4  6.1860165e-3  2.5242465e-2  5.2849599e-3  2.1870218e-2
5  2.1970194e-3  8.1025073e-3  1.3997714e-3  5.8621098e-3
6  3.8207602e-4  3.6586435e-3  2.3394086e-4  1.9140365e-3
7  6.2304502e-7  4.3956393e-6  4.0199581e-7  3.2473474e-6
8  0.0000000e+0  0.0000000e+0  0.0000000e+0  0.0000000e+0

salamander  matching off
0  2.9616042e-4  1.0513077e-3  6.1950965e-4  2.0147730e-3
1  2.9646461e-3  1.1166083e-2  5.4761496e-3  1.8547628e-2
2  1.1498997e-2  4.5265555e-2  2.0161541e-2  7.0089221e-2
3  2.4049038e-2  9.5884994e-2  4.1180073e-2  1.4862122e-1
4  1.6442618e-2  8.2449161e-2  1.5139242e-2  7.9204492e-2
5  6.6300895e-3  2.1790469e-2  3.7184324e-3  1.5781725e-2
6  1.3823655e-3  1.3666384e-2  7.5784722e-4  5.6922287e-3
7  2.7672082e-6  1.8323519e-5  1.8865749e-6  1.4399597e-5
8  0.0000000e+0  0.0000000e+0  0.0000000e+0  0.0000000e+0

salamander  matching on
0  4.6180801e-4  1.6393220e-3  9.6601200e-4  3.1416698e-3
1  4.6228234e-3  1.7411465e-2  8.5390537e-3  2.8921636e-2
2  1.7930583e-2  7.0583358e-2  3.1438237e-2  1.0929132e-1
3  3.7500076e-2  1.4951511e-1  6.4212793e-2  2.3174760e-1
4  2.5639255e-2  1.2856439e-1  2.3606879e-2  1.2350492e-1
5  1.0338412e-2  3.3978250e-2  5.7982153e-3  2.4608715e-2
6  2.1555462e-3  2.1310227e-2  1.1817241e-3  8.8759894e-3
7  4.3149551e-6  2.8572176e-5  2.9417685e-6  2.2453538e-5
8  0.0000000e+0  0.0000000e+0  0.0000000e+0  0.0000000e+0
```

The stereo RMS change between the first and fourth half-second windows was +20.37 dB for MuseScore and +36.83 dB for Salamander, with or without matching. These windows include the instrument's own envelopes and tails. They are not isolated velocity transfer curves or perceived loudness measurements. A single score gain preserves this difference; it cannot make two sample sets equally loud or guarantee that soft attacks are easy to hear.

## Reproduce

From a checkout with new files visible to Nix, run the following in the pinned development shell on ARM Linux. Replace the system attribute on another host. The optional final command is separate from normal builds, checks and preview.

```sh
set -eu
work=$(mktemp -d)
nix build --no-update-lock-file --keep-going --cores 4 -o "$work/release" \
  .#player .#site .#example .#checks.aarch64-linux.relink \
  .#checks.aarch64-linux.example .#checks.aarch64-linux.site \
  .#checks.aarch64-linux.preview .#checks.aarch64-linux.code .#checks.aarch64-linux.tests
(cd "$work/release" && sha256sum --strict -c SHA256SUMS)
mkdir "$work/source"
tar -xf "$work/release/source.tar.gz" -C "$work/source"
(
  cd "$work/source"
  cargo tree --frozen --workspace --target wasm32-unknown-unknown -e normal
  CARGO_TARGET_DIR="$work/scalar" RUSTFLAGS="-Ctarget-feature=-simd128" \
    cargo build --frozen --workspace --release --target wasm32-unknown-unknown -j 4
)
node scripts/sampler/offline.ts "$work/release" "$work/scalar/wasm32-unknown-unknown/release" \
  > "$work/compare.log" 2> "$work/measure.jsonl"
```

## Owner listening handoff

Restart any old preview with `nix run`. Open <http://localhost:3000/music/> in Firefox 161+; a fresh origin such as `nix run -- 4000` avoids an older service worker. Check the player directory in the source link against the release ID above. Start low, keep the slider fixed for comparisons, and toggle 响度平衡 with one bank selected. Compare attacks, relative dynamics, stereo placement, pedal release and tails, then change banks. The [standalone example](../../../../player/README.md#standalone-example) starts at unity without matching. Browser scheduling, uninterrupted playback, subjective quality and release approval remain with Cuskiy.
