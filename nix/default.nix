{ pkgs, rustBin }:
let
  inherit (pkgs) lib nodejs;
  wasm = pkgs.callPackage ./wasm.nix {
    inherit rustBin;
    toolchainFile = ../player/rust-toolchain.toml;
  };
  nodeModules = pkgs.importNpmLock.buildNodeModules {
    inherit nodejs;
    npmRoot = ../.;
    derivationArgs.strictDeps = true;
  };
  player = pkgs.callPackage ./player.nix { inherit wasm nodeModules; };

  # Keep tests, formatting configuration and project records out of the site input.
  siteFiles = lib.fileset.unions [
    ../content
    ../package.json
    ../src
    ../tsconfig.json
  ];
  site = pkgs.stdenvNoCC.mkDerivation {
    pname = "blog-site";
    inherit (lib.importJSON ../package.json) version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = siteFiles;
    };
    strictDeps = true;
    nativeBuildInputs = [ nodejs ];
    env.PLAYER_RELEASE = player.release;
    allowedReferences = [ ];
    dontConfigure = true;

    buildPhase = ''
      runHook preBuild
      ln -s ${nodeModules}/node_modules node_modules
      ln -s ${../static} static
      for project in . src/client src/worker; do
        node_modules/.bin/tsc --project "$project" --noCheck --noEmit
      done
      node src/cli.ts build
      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      mkdir -p "$out"
      cp -R dist/. "$out/"
      runHook postInstall
    '';

    meta.description = "Static blog with the standalone MIDI player";
  };

  example = pkgs.stdenvNoCC.mkDerivation {
    name = "midi-example";
    src = lib.fileset.toSource {
      root = ../player/example;
      fileset = lib.fileset.unions [
        ../player/example/index.html
        ../player/example/main.ts
      ];
    };
    strictDeps = true;
    nativeBuildInputs = [ nodejs ];
    allowedReferences = [ ];
    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      ${nodeModules}/node_modules/.bin/esbuild main.ts --format=esm --target=esnext --outfile=main.js
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      install -Dm644 -t "$out/demo" index.html main.js
      cp -R ${player.release} "$out/web"
      runHook postInstall
    '';
  };

  previewSource = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../src/cli.ts
      ../src/serve.ts
      ../src/lib/fs.ts
    ];
  };
  preview = pkgs.writeShellScriptBin "preview" ''
    exec ${nodejs}/bin/node ${previewSource}/src/cli.ts serve ${site} "$@"
  '';
  previewApp = {
    type = "app";
    program = lib.getExe preview;
    meta.description = "Serve the installed blog locally";
  };

  # Only explicit check targets and the development shell force this import.
  dev = import ./dev.nix {
    inherit
      pkgs
      wasm
      nodeModules
      player
      siteFiles
      site
      example
      preview
      ;
  };
in
{
  packages = {
    inherit site example preview;
    inherit (dev) code tests;
    player = player.release;
    default = site;
  };
  apps = {
    default = previewApp;
    preview = previewApp;
  };
  inherit (dev) checks devShells;
}
