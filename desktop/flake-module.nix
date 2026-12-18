{ ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      pname = "pepperoni-desktop";
      version = "0.1.0";
      # Never include node_modules: it is untracked, so a git-based flake build
      # would not see it anyway, and a path-based build would silently satisfy
      # --cached-only from it instead of populating DENO_DIR.
      src = lib.cleanSourceWith {
        src = ./.;
        filter = path: type:
          lib.cleanSourceFilter path type
          && builtins.baseNameOf path != "node_modules";
      };
      deno = pkgs.deno;

      # Fixed-output hashes for the dependency caches. Regenerate with
      # `deno task deps-hash` whenever deno.json dependencies change.
      depsHash = import ./deps-hash.nix;
      # The task sets this and runs `nix build --impure`, forcing a rebuild with
      # a fake hash so nix reports the real one instead of reusing a stale cache.
      regenerateHashes = builtins.getEnv "PEPPERONI_DEPS_HASH_FAKE" == "1";

      # `deno desktop` downloads a prebuilt runtime (libdenort) at build time.
      # The nix sandbox has no network, so fetch it here and hand it to deno
      # via DENORT_DESKTOP_BIN. Must match the deno version.
      #
      # It also downloads the prebuilt "laufey" webview launcher into
      # $DENO_DIR/laufey/<ver>/webview/<triple>/, so pre-seed that too.
      # Both versions are pinned by the deno release: bump the hashes when
      # nixpkgs bumps deno (the build will tell you the new laufey version).
      laufeyVersion = "0.7.0";
      targets = {
        x86_64-linux = {
          triple = "x86_64-unknown-linux-gnu";
          libdenortHash = "sha256-K6KeOvGYNy80h0zF5uRetr7OgAuerBenMRJL79Saj7I=";
          laufeyHash = "sha256-b0xeBfk0Eowdd/ehzI6FkzEXHPiomg0uGfXAfPCBsjU=";
        };
      };
      target =
        targets.${pkgs.stdenv.hostPlatform.system}
          or (throw "pepperoni-desktop: no prebuilt hashes for ${pkgs.stdenv.hostPlatform.system}");
      libdenortZip = pkgs.fetchurl {
        url = "https://dl.deno.land/release/v${deno.version}/libdenort-${target.triple}.zip";
        hash = target.libdenortHash;
      };
      laufeyTarball = pkgs.fetchurl {
        url = "https://github.com/littledivy/laufey/releases/download/v${laufeyVersion}/laufey-webview-${target.triple}.tar.gz";
        hash = target.laufeyHash;
      };

      # @cucumber/cucumber with patches/cucumber.patch applied (adds the
      # `externalRuntime` option to runCucumber). deno.json `links` points at
      # ./patches/cucumber, which is this derivation's output:
      #   nix build .#cucumber-patched --out-link desktop/patches/cucumber
      cucumberPatched = pkgs.stdenvNoCC.mkDerivation {
        pname = "cucumber-cucumber-patched";
        version = "13.3.0";
        src = pkgs.fetchurl {
          url = "https://registry.npmjs.org/@cucumber/cucumber/-/cucumber-13.3.0.tgz";
          hash = "sha512-6OSoj/SQogJwEjoNrPZ5gtyTDwbmtCDuzJ/hc81nOVhwEBAO6ypgdWd+qCScOdyZxgtQvUWG534LBWb5h9/Y8Q==";
        };
        patches = [ ./patches/cucumber.patch ];
        dontConfigure = true;
        dontBuild = true;
        installPhase = "cp -r . $out";
        dontFixup = true;
      };

      # Put the patched package where deno.json `links` expects it.
      linkCucumber = ''
        rm -rf patches/cucumber
        cp -r ${cucumberPatched} patches/cucumber
        chmod -R u+w patches/cucumber
      '';

      # npm dependencies, fetched with network access (fixed-output derivation).
      denoDeps = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-deps-${version}";
        inherit src;
        nativeBuildInputs = [
          deno
          pkgs.cacert
        ];
        dontConfigure = true;
        buildPhase = ''
          export DENO_DIR=$out
          ${linkCucumber}
          deno install --frozen --entrypoint main.ts
          # Also caches the esbuild npm package that `deno bundle` uses.
          deno bundle --frozen --platform browser -o $TMPDIR/client.js src/client.tsx
        '';
        # Keep only the extracted npm tarballs: sqlite caches and registry
        # packuments (registry.json) change over time and would break the hash.
        installPhase = ''
          find $out -maxdepth 1 -type f -delete
          rm -rf $out/gen $out/location_data
          find $out/npm -name registry.json -delete
          find $out/remote -name '*.metadata.json' -delete
        '';
        dontFixup = true;
        outputHashMode = "recursive";
        outputHashAlgo = "sha256";
        outputHash = if regenerateHashes then lib.fakeHash else depsHash.denoDepsHash;
      };

      # JSR dependencies used only by the tests (jsr:@std/assert). They live in
      # DENO_DIR/remote, which denoDeps prunes, so cache them separately. Keep
      # only the content-addressed modules: npm comes from denoDeps, and
      # metadata/caches are volatile and would make the hash drift.
      denoTestDeps = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-test-deps-${version}";
        inherit src;
        nativeBuildInputs = [
          deno
          pkgs.cacert
        ];
        dontConfigure = true;
        buildPhase = ''
          export DENO_DIR=$out
          ${linkCucumber}
          deno cache tests/runner_test.ts
        '';
        installPhase = ''
          find $out -maxdepth 1 -type f -delete
          rm -rf $out/gen $out/npm $out/location_data
          find $out/remote -name '*.metadata.json' -delete
        '';
        dontFixup = true;
        outputHashMode = "recursive";
        outputHashAlgo = "sha256";
        outputHash = if regenerateHashes then lib.fakeHash else depsHash.denoTestDepsHash;
      };

      # A runnable node_modules tree using the same npm packages already cached
      # for the desktop app. The packaged demo uses it to run cucumber-js.
      demoNodeModules = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-demo-node-modules-${version}";
        inherit src;
        nativeBuildInputs = [ deno ];
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          export DENO_DIR=$TMPDIR/deno
          cp -r ${denoDeps} $DENO_DIR
          chmod -R u+w $DENO_DIR
          ${linkCucumber}
          deno install --cached-only --frozen --entrypoint main.ts
          target=$(find node_modules/.deno -path '*/@cucumber/cucumber/bin/cucumber-js' | head -n1)
          mkdir -p node_modules/.bin
          ln -sf "../${"$"}{target#node_modules/}" node_modules/.bin/cucumber-js
          runHook postBuild
        '';
        installPhase = ''
          mkdir -p $out
          cp -a node_modules $out/node_modules
        '';
      };

      demoProject = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-demo-project";
        dontUnpack = true;
        buildPhase = ''
          mkdir -p $out
          cp -a ${./demo/javascript}/. $out/
          chmod -R u+w $out
          ln -s ${demoNodeModules}/node_modules $out/node_modules
        '';
        installPhase = "true";
      };

      pkg = pkgs.stdenv.mkDerivation {
        inherit pname version src;
        nativeBuildInputs = with pkgs; [
          deno
          unzip
          autoPatchelfHook
          makeWrapper
          wrapGAppsHook3
        ];
        buildInputs = with pkgs; [
          gtk3
          cairo
          glib
          webkitgtk_4_1
          libsoup_3
          glib-networking
          stdenv.cc.cc.lib
        ];
        dontStrip = true;
        dontWrapGApps = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          export DENO_DIR=$TMPDIR/deno
          cp -r ${denoDeps} $DENO_DIR
          chmod -R u+w $DENO_DIR
          ${linkCucumber}

          wasm_anchor=$(find ${denoDeps} -path '*@cucumber*language-service*' -name 'web-tree-sitter.wasm' | head -n1)
          if [ -z "$wasm_anchor" ]; then
            echo "language-service wasm files not found in denoDeps" >&2
            exit 1
          fi
          mkdir -p ./wasm
          cp -r "$(dirname "$wasm_anchor")/." ./wasm/

          mkdir -p $TMPDIR/denort
          unzip -q ${libdenortZip} -d $TMPDIR/denort
          export DENORT_DESKTOP_BIN=$(echo $TMPDIR/denort/libdenort*)

          laufeyDir=$DENO_DIR/laufey/${laufeyVersion}/webview/${target.triple}
          mkdir -p $laufeyDir
          tar xzf ${laufeyTarball} -C $laufeyDir
          echo v${laufeyVersion} > $laufeyDir/.downloaded

          deno bundle --frozen --platform browser --minify -o dist/client.js src/client.tsx
          deno desktop --cached-only --frozen --allow-read --allow-env --allow-net --allow-run --allow-sys --backend webview \
            --include dist/client.js --output ./${pname} main.ts
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          mkdir -p $out/lib $out/share/applications
          cp -r ./${pname} $out/lib/${pname}
          cp -r ./wasm $out/lib/${pname}/wasm
          mv $out/lib/${pname}/*.desktop $out/share/applications/
          runHook postInstall
        '';
        # The launcher must stay next to its .so, so wrap from bin/ instead of
        # letting wrapGAppsHook wrap in place.
        postFixup = ''
          makeWrapper $out/lib/${pname}/${pname} $out/bin/${pname} \
            "''${gappsWrapperArgs[@]}" \
            --prefix PATH : ${lib.makeBinPath [ pkgs.nodejs_22 ]} \
            --set PEPPERONI_WASM_DIR $out/lib/${pname}/wasm \
            --set LAUFEY_RUNTIME_PATH $out/lib/${pname}/${pname}.so
        '';
        meta.mainProgram = pname;
      };

      demo = pkgs.writeShellApplication {
        name = "pepperoni-demo";
        runtimeInputs = [ pkgs.nodejs_22 ];
        text = ''
          exec ${pkg}/bin/${pname} --language javascript --root ${demoProject}
        '';
      };
    in
    {
      packages.desktop = pkg;
      packages.demo = demo;
      packages.cucumber-patched = cucumberPatched;
      # Built directly by `deno task deps-hash` to compute their hashes.
      packages.deno-deps = denoDeps;
      packages.deno-test-deps = denoTestDeps;
      devShells.desktop = pkgs.mkShell {
        packages = [
          deno
          pkgs.nodejs_22
        ];
      };
      apps.desktop = {
        type = "app";
        program = "${pkg}/bin/${pname}";
      };
      apps.demo = {
        type = "app";
        program = "${demo}/bin/pepperoni-demo";
      };

      # Type-check the app offline, reusing the prefetched npm dependencies.
      checks.desktop-typecheck = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-typecheck";
        inherit src;
        nativeBuildInputs = [ deno ];
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          export DENO_DIR=$TMPDIR/deno
          cp -r ${denoDeps} $DENO_DIR
          chmod -R u+w $DENO_DIR
          ${linkCucumber}

          deno check --cached-only --frozen main.ts
          runHook postBuild
        '';
        installPhase = "touch $out";
      };

      # Run the test suite offline. Needs both the npm deps (denoDeps) and the
      # JSR test deps (denoTestDeps) in DENO_DIR.
      checks.desktop-test = pkgs.stdenvNoCC.mkDerivation {
        name = "${pname}-test";
        inherit src;
        # Checks must not require Node: tests that spawn real child runners
        # live in integration_tests/, which run in a separate process.
        nativeBuildInputs = [ deno ];
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME=$TMPDIR
          export DENO_DIR=$TMPDIR/deno
          cp -r ${denoDeps} $DENO_DIR
          chmod -R u+w $DENO_DIR
          cp -r ${denoTestDeps}/* $DENO_DIR/
          chmod -R u+w $DENO_DIR
          ${linkCucumber}

          # main.ts reads dist/client.js at startup; it is gitignored, so
          # bundle it (esbuild is already in the cached deps) before tests.
          deno task bundle
          deno test --cached-only -A tests/
          runHook postBuild
        '';
        installPhase = "touch $out";
      };
    };
}
