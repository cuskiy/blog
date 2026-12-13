# Browser audio dependencies

Rust and Cargo 1.100.1, edition 2024, wasm32-unknown-unknown with SIMD.
Build from the blog checkout with `nix build .#player`. The flake pins
nixpkgs and rust-overlay, and reads rust-toolchain.toml. Nix imports the
npm and Cargo locks and vendors the unmodified Rust crates. The renderer owns
the region, voice and cache lifetimes; the output module owns the final gain.

## Source and distribution inventory

The source of every registry crate is the archive at
`https://static.crates.io/crates/NAME/NAME-VERSION.crate`. Check Cargo.lock for
its SHA-256. The versions below are the
resolved browser graph, not ranges. No native or system audio libraries.

| Packages                                      | Selected license | Use and distribution                                                                   |
| --------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| biquad 0.6.0                                  | MIT              | Per-voice low-pass.                                                                    |
| freeverb 0.2.0                                | MIT              | Stereo reverb. License reproduced below.                                               |
| num-traits 0.2.19, libm 0.2.16, autocfg 1.5.1 | MIT              | Numeric routines and build support. Retain notices.                                    |
| soundfont 0.1.0                               | MIT              | RIFF metadata. Include copyright and permission notice.                                |
| midly 0.5.3                                   | Unlicense        | std + strict only (alloc, no Rayon). Retain dedication and disclaimer.                 |
| dasp_sample 0.11.0                            | MIT              | Stereo sample gain. No transitive dependencies. License reproduced below.              |
| lewton 0.10.2                                 | MIT              | Synchronous default Ogg reader. Retain copyright and license.                          |
| ogg 0.8.0                                     | BSD-3-Clause     | Retain copyright, conditions and disclaimer with binaries and sources. No endorsement. |
| byteorder 1.5.1, tinyvec 1.13.3               | MIT              | Defaults, plus tinyvec alloc. Retain MIT notices.                                      |

The sink uses dasp_sample and Rust's standard library. Include Rust's distribution
copyright and license notices for the pinned standard library
([source](https://github.com/rust-lang/rust/tree/1.100.1)).
Keep SoundFont licenses separate from software licenses.

The blog flake's `checks` include the player's `passthru.tests.relink`.
This checks the recipes and pins in the shipped source archive, rebuilds
both WASM modules from its extracted workspace, then compares their bytes
to the installed release. It does not replace the offline edit exercise.

## dasp_sample (MIT)

The published crate omits the [workspace license](https://github.com/RustAudio/dasp/blob/master/LICENSE-MIT).

The MIT License (MIT)

Copyright (c) 2016 RustAudio Developers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## freeverb (MIT)

The published crate omits the [upstream license](https://raw.githubusercontent.com/irh/freeverb-rs/f6148740d5ed09162be75277827ffb3616839cae/LICENSE).

Copyright (c) 2018 Ian Hobson

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Notices and relinking

Rust standard library copyright notices and license texts are in
rust/COPYRIGHT-library.html and rust/licenses inside source.tar.gz.

The accompanying source.tar.gz is part of this release, not an optional
upstream link. Keep it and notices.txt with the binaries. You may modify
the libraries, relink the application for your own use and reverse engineer
it to debug those changes. The browser talks to WASM through the published
modules' exports; no signature check or proprietary tool is needed.

1. Check `sha256sum -c SHA256SUMS` in the player directory. Unpack
   source.tar.gz into an empty directory outside any Git tree and enter
   it. The included flake uses the same lock, Rust toolchain file and
   nix/wasm.nix as the release. It needs Nix with flakes; neither the
   blog checkout nor npm, rustup or any original build script is needed.
2. Prepare on the target system **while online**: run
   `nix flake archive --no-update-lock-file`, then
   `nix build --no-update-lock-file --no-link .#relink` on the unchanged
   sources. If editing a registry crate, also run
   `nix develop --no-update-lock-file -c cargo --version` now to stage the
   editing shell.
   This stages the locked inputs, Rust including the WASM stdlib
   and build environment. Keep the Nix store and flake input cache intact
   between preparation and offline work; a result link alone does not
   protect build dependencies from garbage collection. For another machine
   stage these inputs on that machine before disconnecting.
3. Edit render/src or sink/src directly. To modify a dependency, copy its
   directory from vendor into `overrides/` at the root of the unpacked tree.
   Add a `[patch.crates-io]` entry in Cargo.toml, for example
   `freeverb = { path = "overrides/freeverb-0.2.0" }`.
   Run `nix develop --offline -c cargo update --offline -p NAME` with the
   crate name to update the local lock for the new source. The relink input
   includes `overrides/`. Do not replace the original release.
4. Run `nix build --offline --no-update-lock-file .#relink`. Cargo uses
   `--frozen` and the included .cargo/config.toml and vendor directory.
   Copy `result/midi_render.wasm` and `result/midi_sink.wasm` into a
   writable copy of the matching release. Recompute hashes and use a new
   URL. No JS or media change is needed for ABI-compatible changes.
   Keep notices and matching modified sources with redistributed binaries.
