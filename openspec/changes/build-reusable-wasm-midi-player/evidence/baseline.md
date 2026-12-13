# Feasibility, 2026-12-12

The reference is the working tree ([revision](head), [status](status)), not a checkout of HEAD. The isolated copy in /tmp/midi.F8ILMVTL/base has its own dist. There are [49 ordered tracks](tracks.json), [51 input digests](media) and [14 normalized page/feed digests](published). The reference check stopped at Prettier in src/client/audio.ts; a direct node src/cli.ts build succeeded. No green baseline check is claimed.

## Firefox 161.0.1 on aarch64 Linux

Headless temporary profile, mock cubeb, playback hint, 48,000 Hz. The first test mistakenly matched current navigation and loaded banks without starting a track. A control oscillator measured 0.999998 at 2 s. The corrected test scoped aria-current to track buttons, discarded the previous analyser before switching, and asserted the selected track and playing state. Warm local storage, 12 s per bank, three.mid:

| Bank              | First sample >0.0001 (ms) |    Peak | Analyser reads | Quiet reads after onset | Content RSS (KiB) | Content %CPU |
| ----------------- | ------------------------: | ------: | -------------: | ----------------------: | ----------------: | -----------: |
| MuseScore General |                       586 | 0.11639 |            228 |                       0 |            514864 |          2.4 |
| Salamander        |                       805 | 0.08634 |            220 |                       0 |            468016 |          3.1 |

The analyser read 2048 frames every ~50 ms. Quiet means maximum below 0.00001. This can miss short gaps. ps reports process-lifetime CPU and endpoint RSS for PID 1584, not isolated window CPU or peak memory. No physical audio or subjective listening was tested. These are comparison points, not an underrun guarantee.

## Locked feasibility build and stereo prototype

The [source and license inventory](../../../../player/DEPENDENCIES.md) records the browser dependencies. Rust/Cargo 1.100.1 were installed in a temporary prefix; target wasm32-unknown-unknown. In a fresh source and target directory, sh prepare.sh verified the release archive and applied the patch with zero fuzz; recursive source diff matched. cargo tree --locked -e features --target wasm32-unknown-unknown contained no native audio, threads or Rayon. cargo build --release --locked --target wasm32-unknown-unknown succeeded. WebAssembly.Module.imports returned [] for both modules. The render entry at this stage exported a block size only.

Repeated on the [fully linked candidate](imports.txt): Node 24.22.2 compiled and instantiated both modules with no import object. Both have empty import lists and unshared ArrayBuffer memory. Initial memory before loading media: 18 WASM pages (renderer), 17 (sink). The [locked Cargo feature graph](features.txt) uses depth prefixes, with checkout paths removed.

A separate Rust worker oscillator instantiated via instantiateStreaming on localhost:39420 sent 32 transferable planar blocks of 1024 stereo frames directly through MessageChannel. The page compiled the sink via compileStreaming. AudioWorklet instantiated the module synchronously. The secure context reported crossOriginIsolated=false. A channel splitter and two analysers measured the expected 0.5 and 0.25 peaks for 375 Hz and 750 Hz. The processor consumed 32768 frames in 128-frame quanta, zero missing frames, 1507328 bytes of WASM memory both before and after. The worker was terminated, the node disconnected and port closed, and context.state was closed. This proves transport feasibility, not sustained synthesis.
