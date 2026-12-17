{
  description = "Pepperoni Cucumber demo project - Perl";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in {
      devShells = forEachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.perl
            pkgs.perlPackages.Appcpanminus
            pkgs.gcc
            pkgs.gnumake
          ];
        };
      });

      apps = forEachSystem (pkgs:
        let
          runner = pkgs.writeShellApplication {
            name = "test-perl";
            runtimeInputs = [
              pkgs.perl
              pkgs.perlPackages.Appcpanminus
              pkgs.gcc
              pkgs.gnumake
            ];
            text = ''
              set -euo pipefail
              export C_INCLUDE_PATH="${pkgs.libxcrypt}/include''${C_INCLUDE_PATH:+:''${C_INCLUDE_PATH}}"
              export LIBRARY_PATH="${pkgs.libxcrypt}/lib''${LIBRARY_PATH:+:''${LIBRARY_PATH}}"
              workdir=$(mktemp -d)
              trap 'rm -rf "$workdir"' EXIT
              cp -r ${self} "$workdir/project"
              chmod -R u+w "$workdir/project"
              cd "$workdir/project"
              cpanm --notest --local-lib-contained local --installdeps .
              export PATH="$PWD/local/bin:$PATH"
              export PERL5LIB="$PWD/local/lib/perl5"
              pherkin features
            '';
          };
        in {
          default = {
            type = "app";
            program = "${runner}/bin/test-perl";
          };
        });
    };
}
