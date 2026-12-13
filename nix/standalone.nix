# Installed as nix/default.nix inside source.tar.gz.
{ pkgs, rustBin }:
let
  wasm = pkgs.callPackage ./wasm.nix {
    inherit rustBin;
    toolchainFile = ../rust-toolchain.toml;
  };
  # Keep editor files, local output links and the shell out of the link input.
  relink = wasm.link (
    pkgs.lib.fileset.toSource {
      root = ../.;
      fileset = pkgs.lib.fileset.unions [
        ../.cargo/config.toml
        ../Cargo.toml
        ../Cargo.lock
        ../render
        ../sink
        (pkgs.lib.fileset.maybeMissing ../overrides)
        ../vendor
      ];
    }
  );
in
{
  packages = {
    inherit relink;
    default = relink;
  };
  apps = { };
  checks = { inherit relink; };
  devShells.default = pkgs.mkShell { packages = [ wasm.devRust ]; };
}
