{ ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      pkg = pkgs.writeShellApplication {
        name = "generate-feature";
        runtimeInputs = [ pkgs.deno ];
        text = ''
          exec ${./generate.ts} "$@"
        '';
      };
    in
    {
      packages.generate-feature = pkg;
      apps.generate-feature = {
        type = "app";
        program = "${pkg}/bin/generate-feature";
      };
    };
}
