{
  description = "Pepperoni Cucumber demo project - Ruby";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in {
      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.ruby
            pkgs.bundler
          ];
        };
      });

      apps = forEachSystem (pkgs:
        let
          runner = pkgs.writeShellApplication {
            name = "test-ruby";
            runtimeInputs = [
              pkgs.ruby
              pkgs.bundler
            ];
            text = ''
              set -euo pipefail
              workdir=$(mktemp -d)
              trap 'rm -rf "$workdir"' EXIT
              cp -r ${self} "$workdir/project"
              chmod -R u+w "$workdir/project"
              cd "$workdir/project"
              bundle config set --local path vendor/bundle
              bundle install
              bundle exec cucumber
            '';
          };
        in {
          default = {
            type = "app";
            program = "${runner}/bin/test-ruby";
          };
        });
    };
}
