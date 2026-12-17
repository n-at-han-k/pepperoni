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

Check Pepperoni's language adapters against all 16 demo projects (config
discovery, scenario listing, and runtime output translation). Every demo
language requires a registered adapter and runtime expectation, so runtime
stubs fail this check:

```sh
deno task test-runners
```

The offline fixture and runtime-translation checks live separately in
`integration_tests/` so the Nix `tests/` check stays fast and never loads
flakes or toolchains:

```sh
deno test -A integration_tests/
```

Expectations for both harnesses are declared in
`integration_tests/language_demo_expectations.ts`. All 16 demo languages are
required to have registered adapters and passing runtime tests; an adapter left
as a TODO stub fails `test-runners` and the integration tests.
