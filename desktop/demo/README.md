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

The fast, offline fixture checks live in `tests/demo_test.ts` and run as part
of the normal test suite:

```sh
deno test -A tests/demo_test.ts
```

Expectations for both harnesses are declared in `scripts/demo_cases.ts`.
Adapter runtimes that are still TODO stubs are reported as skipped by
`test-runners` unless `--require-runtime` is passed.
