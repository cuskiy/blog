{
  pkgs,
  wasm,
  nodeModules,
  player,
  siteFiles,
  site,
  example,
  preview,
}:
let
  inherit (pkgs) lib nodejs;
  web = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      siteFiles
      ../.github
      ../.prettierignore
      ../AGENTS.md
      ../README.md
      ../eslint.config.js
      ../openspec
      ../package-lock.json
      ../player/README.md
      ../player/DEPENDENCIES.md
      ../player/web
      ../player/example
      ../prettier.config.js
      ../scripts
      ../stylelint.config.js
      ../test
    ];
  };
  webInputs = [
    nodejs
    pkgs.writableTmpDirAsHomeHook
  ];
  webCheck =
    {
      name,
      localNetworking ? false,
    }:
    command:
    pkgs.runCommand name
      {
        strictDeps = true;
        nativeBuildInputs = webInputs;
        __darwinAllowLocalNetworking = localNetworking;
      }
      ''
        cp -R --no-preserve=mode ${web} work
        cd work
        ln -s ${nodeModules}/node_modules node_modules
        ${command}
        touch "$out"
      '';
  webCode = webCheck { name = "blog-web-code"; } "npm run code:web";
  nixCode =
    pkgs.runCommand "blog-nix-code"
      {
        strictDeps = true;
        nativeBuildInputs = [ pkgs.nixfmt ];
      }
      ''
        nixfmt --check ${../flake.nix} ${../nix}/*.nix
        touch "$out"
      '';
  rustCode =
    pkgs.runCommand "midi-code"
      {
        strictDeps = true;
        nativeBuildInputs = [ wasm.devRust ];
      }
      ''
        cd ${player.sources}
        export CARGO_HOME="$TMPDIR/cargo" CARGO_TARGET_DIR="$TMPDIR/target"
        export CARGO_BUILD_JOBS="$NIX_BUILD_CORES"
        cargo fmt --all --check
        cargo check --frozen --workspace --all-targets
        cargo clippy --frozen --workspace --all-targets --no-deps -- -D warnings
        RUSTFLAGS=${wasm.flags} cargo check --frozen --workspace --target ${wasm.target}
        touch "$out"
      '';

  webTests =
    webCheck
      {
        name = "blog-web-tests";
        localNetworking = true;
      }
      ''
        ln -s ${../static} static
        npm run test:web
      '';
  rustTests =
    pkgs.runCommandCC "midi-tests"
      {
        strictDeps = true;
        nativeBuildInputs = [ wasm.rust ];
      }
      ''
        cp -R --no-preserve=mode ${player.sources} player
        ln -s ${../static} static
        cd player
        export CARGO_HOME="$TMPDIR/cargo"
        cargo test --frozen --release --workspace --jobs "$NIX_BUILD_CORES"
        touch "$out"
      '';

  # Audit the store paths consumed by preview and Pages, not a rebuild with tests enabled.
  installedSite = webCheck { name = "blog-installed"; } ''
    npm run verify:output -- ${site}
    diff -r --no-dereference ${player.release} ${site}/assets/player/*
  '';
  installedExample =
    pkgs.runCommand "midi-example-check"
      {
        strictDeps = true;
        nativeBuildInputs = [ nodejs ];
      }
      ''
        node --input-type=module --check < ${example}/demo/main.js
        diff -r --no-dereference ${player.release} ${example}/web
        touch "$out"
      '';
  installedPreview = pkgs.runCommand "blog-preview-check" { strictDeps = true; } ''
    ${lib.getExe pkgs.shellcheck-minimal} ${lib.getExe preview}
    touch "$out"
  '';

  code = pkgs.linkFarm "blog-code" {
    nix = nixCode;
    rust = rustCode;
    web = webCode;
  };
  tests = pkgs.linkFarm "blog-tests" {
    inherit code;
    rust = rustTests;
    web = webTests;
  };
in
{
  inherit code tests;
  checks = {
    inherit code tests;
    site = installedSite;
    example = installedExample;
    preview = installedPreview;
    inherit (player.release.tests) relink;
  };
  devShells.default = pkgs.mkShell {
    packages = [
      nodejs
      pkgs.nixfmt
      wasm.devRust
    ];
  };
}
