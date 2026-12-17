{
  description = "Pepperoni Cucumber demo project - Rust cucumber-rs";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in {
      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.cargo
            pkgs.rustc
          ];
        };
      });

      apps = forEachSystem (pkgs:
        let
          runner = pkgs.writeShellApplication {
            name = "test-rust";
            runtimeInputs = [
              pkgs.cargo
              pkgs.rustc
            ];
            text = ''
              set -euo pipefail
              workdir=$(mktemp -d)
              trap 'rm -rf "$workdir"' EXIT
              cp -r ${self} "$workdir/project"
              chmod -R u+w "$workdir/project"
              cd "$workdir/project"
              cargo run --quiet
            '';
          };
        in {
          default = {
            type = "app";
            program = "${runner}/bin/test-rust";
          };
        });
    };
}
