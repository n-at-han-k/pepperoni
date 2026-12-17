# Demo projects

Each directory is a self-contained Cucumber project with its own `flake.nix`
and app:

```sh
nix run ./demo/javascript
```

## Running the demo test harnesses

Check the expected native outcome of every standalone flake app (network and
toolchains required; each app runs in a temporary copy):

```sh
deno task test-demos
deno task test-demos -- --language java --language kotlin
```

Check Pepperoni's language adapters against the same fixtures (config
discovery, scenario listing, step-definition resolution, and runtime output
translation where implemented):

```sh
deno task test-runners
deno task test-runners -- --require-runtime
```

The offline fixture and runtime-translation checks live separately in
`integration_tests/` so the Nix `tests/` check stays fast and never loads
flakes or toolchains:

```sh
deno test -A integration_tests/
```

Expectations for both harnesses are declared in `integration_tests/language_demo_expectations.ts`.
All 11 adapter runtimes are exercised by `test-runners`; `--require-runtime`
fails if an adapter runtime is ever left as a TODO stub.
