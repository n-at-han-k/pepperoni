# Pepperoni

## desktop

![Pepperoni desktop showing tests running](res/desktop-screenshot.png)

```sh
nix run github:n-at-han-k/pepperoni#desktop -- --language <language> --root <dir>
nix run github:n-at-han-k/pepperoni#desktop -- --language <language> --root <dir> --name <regex>
nix run github:n-at-han-k/pepperoni#desktop -- --language <language> --root <dir> --tags <expr>
nix run github:n-at-han-k/pepperoni#desktop -- --language <language> --root <dir> --mcp-port <port>
nix run github:n-at-han-k/pepperoni#desktop -- --language <language> --root <dir> <feature-or-dir>...
```

`<language>`: `javascript`, `typescript`, `ruby`, `go`, `java`, `scala`, `kotlin`, `csharp`, `php`, `python`, `rust`

MCP: `http://127.0.0.1:8788/mcp` (`--mcp-port` / `PEPPERONI_MCP_PORT`, default `8788`)

### demo

```sh
nix run github:n-at-han-k/pepperoni#demo
```

### demo projects

```sh
nix run ./desktop/demo/javascript
```

`desktop/demo/`: `c`, `cpp`, `csharp`, `dart`, `elixir`, `go`, `java`, `javascript`, `kotlin`, `perl`, `php`, `python`, `ruby`, `rust`, `scala`, `typescript`

### tests

```sh
nix flake check
nix develop .#desktop --command deno task test-demos
nix develop .#desktop --command deno task test-runners
nix develop .#desktop --command deno test -A integration_tests/
```

## generate-feature

```sh
nix run github:n-at-han-k/pepperoni#generate-feature -- path/to/spec.yaml
```

Input (`path/to/spec.yaml`):

```yaml
features:
  - title: File manager
    description: |
      As a user
      I want to manage files
      So that I can do work
    usage:
      - I want to create a file
      - I want to delete a file
```

Output (`features/file-manager.feature`):

```gherkin
Feature: File manager
  As a user
  I want to manage files
  So that I can do work

  Scenario: I want to create a file
    When I ...
    Then ...

  Scenario: I want to delete a file
    When I ...
    Then ...
```
