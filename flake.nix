{
  description = "Static blog and standalone MIDI player";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.rust-overlay = {
    url = "github:oxalica/rust-overlay";
    inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    { nixpkgs, rust-overlay, ... }:
    let
      hosts = nixpkgs.lib.intersectLists nixpkgs.lib.systems.flakeExposed [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      systems = nixpkgs.lib.genAttrs hosts (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        import ./nix {
          inherit pkgs;
          rustBin = rust-overlay.lib.mkRustBin { } pkgs;
        }
      );
      select = field: builtins.mapAttrs (_: project: project.${field}) systems;
    in
    {
      packages = select "packages";
      apps = select "apps";
      formatter = nixpkgs.lib.genAttrs hosts (
        system:
        nixpkgs.legacyPackages.${system}.nixfmt-tree.override {
          settings.excludes = [ "player/target/**" ];
        }
      );
      checks = select "checks";
      devShells = select "devShells";
    };
}
