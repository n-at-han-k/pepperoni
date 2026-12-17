{
  description = "Pepperoni Cucumber demo project - C++";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in {
      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.cmake
            pkgs.gcc
            pkgs.gnumake
          ];
        };
      });

      apps = forEachSystem (pkgs:
        let
          runner = pkgs.writeShellApplication {
            name = "test-cpp";
            runtimeInputs = [
              pkgs.cmake
              pkgs.gcc
              pkgs.gnumake
            ];
            text = ''
              set -euo pipefail
              workdir=$(mktemp -d)
              trap 'rm -rf "$workdir"' EXIT
              cp -r ${self} "$workdir/project"
              chmod -R u+w "$workdir/project"
              cd "$workdir/project"
              cmake -S . -B build
              cmake --build build
              ./build/runner features/file-manager.feature
            '';
          };
        in {
          default = {
            type = "app";
            program = "${runner}/bin/test-cpp";
          };
        });
    };
}
