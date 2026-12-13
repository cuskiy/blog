{
  lib,
  nodejs,
  runCommand,
  rustPlatform,
  stdenvNoCC,
  wasm,
  nodeModules,
}:
let
  vendor = rustPlatform.importCargoLock { lockFile = ../player/Cargo.lock; };
  sources = stdenvNoCC.mkDerivation {
    name = "midi-sources";
    src = lib.fileset.toSource {
      root = ../player;
      fileset = lib.fileset.unions [
        ../player/Cargo.toml
        ../player/Cargo.lock
        ../player/rust-toolchain.toml
        ../player/render
        ../player/sink
      ];
    };
    strictDeps = true;
    allowedReferences = [ ];
    dontConfigure = true;
    dontBuild = true;
    # Preserve the corresponding sources, including any upstream shebangs.
    dontFixup = true;
    installPhase = ''
      runHook preInstall
      mkdir -p "$out"/{vendor,.cargo}
      cp -R ./. "$out/"
      cp -RL ${vendor}/*-*/ "$out/vendor/"
      cat > "$out/.cargo/config.toml" <<'EOF'
      [source.crates-io]
      replace-with = "locked"
      [source.locked]
      directory = "vendor"
      EOF
      runHook postInstall
    '';
  };

  decodedMiB = 512;
  modules = wasm.link sources;
  bindings = stdenvNoCC.mkDerivation {
    name = "midi-bindings";
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../package.json
        ../tsconfig.json
        ../src/client/tsconfig.json
        ../src/worker/tsconfig.json
        ../player/web
      ];
    };
    strictDeps = true;
    nativeBuildInputs = [ nodejs ];
    allowedReferences = [ ];
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      export PATH="${nodeModules}/node_modules/.bin:$PATH"
      cd player
      mkdir -p site resolved/web/worker
      for project in web web/worker; do
        tsc --project "$project" --showConfig > "resolved/$project/tsconfig.json"
      done
      esbuild web/index.ts web/worker/render.ts web/sink.ts --bundle --format=esm --target=esnext \
        --outdir=site --define:__DECODED_MIB__=${toString decodedMiB} --entry-names='[name]'
      tsc --project web/worker --noCheck --noEmit
      tsc --project web --noCheck --declaration --emitDeclarationOnly --noEmit false --outDir site
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      mkdir -p "$out"
      cp -R site web "$out/"
      cp -R resolved/web/. "$out/web/"
      runHook postInstall
    '';
  };

  # Exercise the shipped dependency tree, not a second copy of the build inputs.
  checkRelink =
    package:
    let
      extracted = runCommand "midi-sources" { strictDeps = true; } ''
        (cd ${package} && sha256sum --strict --check SHA256SUMS)
        mkdir -p "$out"
        tar -xzf ${package}/source.tar.gz -C "$out"
        diff -u ${./wasm.nix} "$out/nix/wasm.nix"
        diff -u ${./standalone.nix} "$out/nix/default.nix"
        diff -u ${../player/rust-toolchain.toml} "$out/rust-toolchain.toml"
        diff -u ${../flake.nix} "$out/flake.nix"
        diff -u ${../flake.lock} "$out/flake.lock"
      '';
      rebuilt = wasm.link extracted;
    in
    runCommand "midi-check-relink" { strictDeps = true; } ''
      for module in midi_render.wasm midi_sink.wasm; do
        cmp ${package}/"$module" ${rebuilt}/"$module"
      done
      touch "$out"
    '';

  release = stdenvNoCC.mkDerivation (finalAttrs: {
    name = "midi-player";
    strictDeps = true;
    allowedReferences = [ ];
    dontUnpack = true;
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      mkdir -p source/{rust,nix}
      cd source
      cp -R ${sources}/. .
      cp -R ${bindings}/web web
      cp ${../flake.nix} flake.nix
      cp ${../flake.lock} flake.lock
      cp ${./standalone.nix} nix/default.nix
      cp ${./wasm.nix} nix/wasm.nix
      cp ${../player/README.md} README.md
      cp ${../player/DEPENDENCIES.md} DEPENDENCIES.md
      printf '%s\n' '{"type":"module","private":true}' > package.json
      cp -RL ${wasm.rust}/share/doc/rust/{COPYRIGHT-library.html,licenses} rust/
      {
        cat DEPENDENCIES.md
        for file in vendor/{autocfg-*/LICENSE-MIT,biquad-*/LICENSE-MIT,byteorder-*/LICENSE-MIT,lewton-*/LICENSE,libm-*/LICENSE.txt,num-traits-*/LICENSE-MIT,ogg-*/LICENSE,soundfont-*/LICENSE,tinyvec-*/LICENSE-MIT.md} rust/licenses/MIT.txt; do
          printf '\n%s\n\n' "$file"
          cat "$file"
        done
        printf '\nmidly 0.5.3 (negamartin), The Unlicense\n\n'
        cat vendor/byteorder-*/UNLICENSE
      } > ../notices.txt
      tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u+rwX,go+rX,go-w' \
        -cf - . | gzip -n > ../source.tar.gz
      cd ..
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      install -Dm644 -t "$out" ${modules}/*.wasm ${bindings}/site/* notices.txt source.tar.gz
      (cd "$out" && LC_ALL=C sha256sum -- *.js *.wasm *.d.ts notices.txt source.tar.gz > SHA256SUMS)
      runHook postInstall
    '';
    passthru.tests.relink = checkRelink finalAttrs.finalPackage;
    meta.description = "Standalone Rust/WASM MIDI player and its corresponding sources";
  });
in
{
  inherit sources release;
}
