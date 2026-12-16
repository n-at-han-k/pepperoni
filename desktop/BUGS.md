# Bugs / known issues

## High priority

### 1. JavaScript config path breaks `loadConfiguration`
- **Where:** `languages/javascript.ts:21-26`
- **Problem:** `findConfig()` returns an absolute path, but cucumber-js's `fromFile()` does `path.join(cwd, file)`. The result is e.g. `/root/home/user/project/cucumber.json`.
- **Repro:**
  ```sh
  deno run -A main.ts --language javascript --root ../refs/cucumber-js --list
  # Error: ENOENT ... /refs/cucumber-js/home/.../cucumber.json
  ```
- **Fix:** pass a path relative to `root` (or the basename).

### 2. Ruby config parsing breaks on quoted arguments
- **Where:** `languages/ruby.ts:27-45`
- **Problem:** `String(profiles.default).split(/\s+/)` ignores shell quoting. `--tags "not @jruby"` becomes tokens `--tags`, `"not`, `@jruby"`, and `@jruby"` is treated as a feature path.
- **Repro:**
  ```sh
  deno run -A main.ts --language ruby --root ../refs/cucumber-ruby --list
  # Error: ENOENT ... /refs/cucumber-ruby/@jruby"
  ```
- **Also:**
  - cucumber-ruby uses `Shellwords.shellwords`
  - `default` may be a String or an Array
  - `-p`/`--profile` includes are skipped but not expanded
  - `--tags=...` and combined short flags aren't handled
  - ERB stripping (`<%.*?%>`) is crude
- **Fix:** shell-style tokenization, Array support, profile expansion.

### 3. Go `file:line` paths never match godog events
- **Where:** `languages/go.ts:105-107` (location matching in `go.ts:136-230`)
- **Problem:** Godog's parser (`refs/godog/internal/parser/parser.go:129-137`) appends `:line` to `feature.Uri` and `pickle.Uri` when given `file:line`. Its event location is then `file.feature:12:12`. `at()` takes everything before the last colon as the filename (`file.feature:12`), so `key(root, file, line)` never matches `cases`.
- **Result:** all runtime events are ignored, yet the run returns `success: true` because `sawRunFinished` is true and `failed` remains false.
- **Also:** godog's line filter only matches the scenario line, so selecting an example-row line for a Scenario Outline finds no pickles.
- **Fix:** don't rely on godog's `:line` URI rewriting (pass whole files and ignore unselected cases), or normalize the `uri:line` suffix in event locations; handle example rows explicitly.

## Medium

### 4. Wrong `meta` envelope for Ruby/Go
- **Where:** `languages/support/messages_runtime.ts:40`
- **Problem:** Child `meta` is dropped, while outer cucumber-js emits its own `meta` claiming implementation `cucumber-js`. Ruby/Go runs report the wrong implementation.
- **Also:** child `parseError` and `testRunFinished.message` are dropped.
- **Fix:** let adapters override the `meta` envelope.

### 5. Go success calculation is incomplete
- **Where:** `languages/go.ts:239-248`
- **Problem:** Only step statuses set `failed`. Ignores:
  - child process exit code
  - hook failures
  - `TestCaseFinished` status
  - zero-step scenarios
  - failures in unrelated Go tests (since `go test .` runs the whole package)
- **Fix:** account for process status/event status; scope `go test` to the godog suite (e.g. `-run`).

### 6. Brittle godog config discovery
- **Where:** `languages/go.ts:64-72`
- **Problem:** regex only reads top-level `*_test.go` and single-line `Paths: []string{...}` literals; misses subpackages, multiline declarations, variables.

### 7. `stop()` may leave child processes running
- **Where:** `languages/support/process.ts`, `runner.ts:61-64`
- **Problem:** aborting kills only the direct child. Wrappers like `npx`→node, `go test`→test binary, or `bundle exec` may leave grandchildren running.
- **Fix:** kill the process group or exec/replace the process.

### 8. `list()` lacks data needed to display tests
- **Where:** `runner.ts:37-39`
- **Problem:** `loadSources()` `plan` only contains `name`, `uri`, `location`; drops `gherkinDocument`/`pickle` data (steps, tags, backgrounds, outlines, descriptions).

## Lower / design notes

- **`runner.ts:50`** overwrites project `formats`, so configured file formatters/publish are ignored.
- **`runner.ts:66-73`** selection `paths` replaces config paths instead of filtering; tags are ANDed with config tags.
- **Config forwarding:** runtime options (`dryRun`, `failFast`, `retry`, `strict`, etc.) are resolved by outer cucumber-js but only partially reach children. JS/Ruby children rely on their own config files; selection/runtime overrides applied on the desktop side won't reach them.
- **`main.ts`** only handles SIGINT (not SIGTERM); `--list` errors print only the message, not uri/line.
