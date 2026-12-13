# Shared verbatim with the unpacked source release.
{
  stdenv,
  rustBin,
  toolchainFile,
}:
let
  toolchain = (builtins.fromTOML (builtins.readFile toolchainFile)).toolchain;
  # The release compiler needs the WASM target, not rustfmt or Clippy.
  rust = rustBin.fromRustupToolchain (toolchain // { components = [ ]; });
  target = "wasm32-unknown-unknown";
  flags = "-Ctarget-feature=+simd128";
in
{
  inherit rust target flags;
  devRust = rustBin.fromRustupToolchain toolchain;

  # The source tree already contains its Cargo source replacement and vendor
  # directory. Use the same frozen workspace for both builds, without refetching.
  link =
    src:
    stdenv.mkDerivation {
      name = "midi-wasm";
      inherit src;
      strictDeps = true;
      nativeBuildInputs = [ rust ];
      allowedReferences = [ ];
      dontConfigure = true;
      enableParallelBuilding = true;

      buildPhase = ''
        runHook preBuild
        export CARGO_HOME="$TMPDIR/cargo"
        export CARGO_ENCODED_RUSTFLAGS="${flags}"$'\x1f'"--remap-path-prefix=$PWD=/player"
        cargo build --frozen --workspace --release --target ${target} --jobs "$NIX_BUILD_CORES"
        runHook postBuild
      '';

      installPhase = ''
        runHook preInstall
        install -Dm644 -t "$out" target/${target}/release/midi_{render,sink}.wasm
        runHook postInstall
      '';
    };
}
