{
  description = "Pepperoni Cucumber demo project - Dart";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in {
      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.dart
          ];
        };
      });

      apps = forEachSystem (pkgs:
        let
          runner = pkgs.writeShellApplication {
            name = "test-dart";
            runtimeInputs = [
              pkgs.dart
            ];
            text = ''
              set -euo pipefail
              workdir=$(mktemp -d)
              trap 'rm -rf "$workdir"' EXIT
              cp -r ${self} "$workdir/project"
              chmod -R u+w "$workdir/project"
              cd "$workdir/project"
              dart pub get
              dart run run.dart
            '';
          };
        in {
          default = {
            type = "app";
            program = "${runner}/bin/test-dart";
          };
        });
    };
}
