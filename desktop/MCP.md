# Pepperoni MCP Server Design

Status: implemented (v1)

## Purpose

Pepperoni should expose an MCP server **in the same process as the desktop app**,
backed by the same live state the UI uses. The agent should be able to:

- read the current project, test tree, step definitions, and live run state;
- start and stop test runs;
- inspect failures and step error messages;
- wait for a run or a filesystem/test change to complete;
- see exactly the same state as the desktop window.

The MCP server is not a remote service and does not keep a second copy of the
application state.

## Research summary and motivation

MCP is JSON-RPC 2.0 over either **stdio** or **Streamable HTTP**. The transport
choice is about how a host reaches the server, not about where the application
lives.

- A local MCP server runs on the same machine as the application, either as a
  subprocess over stdio or as a localhost HTTP endpoint.
- A remote MCP server only makes sense when the application/data it fronts is
  remote or shared.
- MCP itself does not store application state. The application/domain holds the
  state; the MCP server exposes tools and resources over it.
- Newer MCP revisions removed implicit protocol sessions (SEP-2575 and related
  work), reinforcing that state belongs in the application, not in a protocol
  session or an MCP server's memory.
- `chrome-devtools-mcp` is the local-state example: a local server with tools
  that act on live browser state (navigation, snapshots, evaluation), rather
  than shipping browser state to a remote service.

Pepperoni is already a stateful local application: it owns the test catalog,
the active run, the file watcher, and the event stream consumed by the UI.
Putting MCP in the same process is therefore both simpler and more correct than
proxying through another state store.

References:

- MCP architecture: https://modelcontextprotocol.io/docs/2025-06-18/learn/architecture
- MCP transports: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
- SEP-2575 (stateless MCP): https://modelcontextprotocol.io/seps/2575-stateless-mcp
- Local vs remote MCP discussion: https://github.com/modelcontextprotocol/modelcontextprotocol/issues/630
- Chrome DevTools MCP: https://github.com/ChromeDevTools/chrome-devtools-mcp

## Current authoritative state in Pepperoni

`main.ts` and `src/run_server.ts` already hold the state needed by the agent:

| State | Owner | Contents |
| --- | --- | --- |
| Test catalog | `currentTests: TestView[]` in `main.ts` | features, scenarios, tags, steps, feature lines, resolved step definition locations |
| Project metadata | `runner` | root, language, loaded config, selection |
| Watcher | `watchProject` / `refreshProject` | updates `currentTests` and clears stale results on changes |
| Run state | `RunController.state` | runId, status, duration, per-test statuses and errors, per-step statuses/errors |
| Active run control | `RunController` | single-flight `start()`, `stop()`, `running` |
| Event stream | `serverEvents$` (`Subject<ServerEvent>`) | run events plus `tests` events, consumed by `/api/events` SSE |
| Editor actions | `src/open_editor.ts` | open feature/definition files through `launch-editor` |

All new MCP reads and mutations must go through this existing state:

- `run_tests` must call the same `RunController.start()` path as `/api/run`,
  including merging the startup `selection`.
- `stop_tests` must call `RunController.stop()`.
- Test listing must return the current `currentTests` snapshot (or a filtered
  view), not a separately parsed cache.
- Filesystem changes must flow through the existing watcher/refresh path so
  UI SSE and MCP resources stay consistent.

## Architecture

```
                         ┌─────────────────────────────────────────┐
                         │ Pepperoni desktop process               │
                         │                                         │
  UI (WebView) ◀─SSE──── │  serverEvents$ / /api/events            │
                         │          ▲                              │
                         │          │ emits                       │
                         │  ┌───────┴────────┐   ┌──────────────┐  │
                         │  │ RunController  │◀──│ MCP server   │  │
                         │  │ state + runner │   │ /mcp         │  │
                         │  └───────▲────────┘   └──────┬───────┘  │
                         │          │                   │          │
                         │  ┌───────┴────────┐   JSON-RPC/HTTP      │
                         │  │ currentTests   │          │          │
                         │  │ + watcher      │          │          │
                         │  └────────────────┘          │          │
                         └───────────────────────────────┼──────────┘
                                                         │
                                              Agent host (localhost)
```

The MCP endpoint is another frontend to the same in-memory application state as
the React UI and the `/api/*` endpoints.

### Transport and endpoint

- Use **Streamable HTTP** served over localhost (`127.0.0.1`), implemented with
  the official TypeScript MCP SDK (`@modelcontextprotocol/sdk`, v1.x for broad
  client compatibility; upgrade path to the v2 `@modelcontextprotocol/server`
  packages is possible later).
- Endpoint: `POST /mcp` on a stable local address.
  - Because the desktop webview may use an ephemeral UI port, serve MCP on a
    dedicated configurable local port: `--mcp-port` / `PEPPERONI_MCP_PORT`,
    default `8788`. It is a second `Deno.serve` listener in the same process,
    so it shares all state and requires no IPC.
  - Also write a small discovery file (e.g. `$XDG_RUNTIME_DIR/pepperoni/mcp.json`
    or `./.pepperoni-mcp.json` for dev) containing `{ url, port, pid }` if
    port conflicts require fallback.
  - Optionally expose the same handler on the UI server at `/mcp` for
    development convenience; the stable listener is the primary documented
    address.
- Start with **stateless JSON responses** (`sessionIdGenerator: undefined`,
  `enableJsonResponse: true`) where every POST is self-contained. Application
  state lives in `currentTests`/`RunController`, not in the MCP transport
  session. This survives reconnects and avoids stale session state.
- If resource subscriptions/notifications are added later, either use a
  stateful transport session only for subscription bookkeeping or the newer
  subscription stream, while keeping application state in the app process.
- `GET /mcp` may return 405 until notifications/subscriptions are implemented.
- Reject invalid `Origin` headers (allow absent/loopback CLI clients) and bind
  only to `127.0.0.1`.

### State revisions

Add monotonic revisions so agents and MCP notifications can detect changes:

- `testsRevision`: incremented whenever `currentTests` changes (initial load,
  watcher refresh, config reload).
- `runRevision`: incremented on every `RunEvent` (run start/finish, test/step
  updates).
- Include `{ testsRevision, runRevision }` in tool/resource snapshots.
- Existing `serverEvents$` is the single source for pushing updates to both
  `/api/events` and optional MCP resource notifications.

Watcher behavior remains unchanged: feature/config/support edits refresh
`currentTests`, sync/prune stale result keys through `RunController.syncTests`,
and emit a `tests` event.

## MCP surface

### Resources

Resources expose read-only snapshots of app state. All JSON resources use
`application/json`.

| URI | Description | Content |
| --- | --- | --- |
| `pepperoni://state` | Current project and run overview | `{ project, testsRevision, runRevision, running, testsCount, run }` |
| `pepperoni://tests` | Current test catalog | Full `TestView[]` including steps with lines and resolved `definition` locations |
| `pepperoni://tests/{uri}:{line}` | One scenario | Matching `TestView` plus latest `TestState` and step results; resource template |
| `pepperoni://run` | Current run state | `{ runId, status, durationMs, message, running, tests: Record<key, TestState> }` |

Notes:

- `TestView` keys use the existing stable `testKey()` format
  `features/...feature:line`. Step resolution uses the existing adapter-provided
  `definition` locations.
- `pepperoni://state` is the compact resource an agent should read first.
- Returning the current run state in resources means an agent that reconnects
  sees the same live state as the UI snapshot.

### Tools

Tools mutate or query the live state. Inputs are JSON Schema/zod validated.

| Tool | Input | Behavior / result |
| --- | --- | --- |
| `list_tests` | `{ path?: string, tag?: string, name?: string, status?: TestStatus }` | Filtered compact list: `{ key, feature, name, uri, line, tags, status?, durationMs? }`. Uses live `currentTests` + `RunController.state.tests`. |
| `get_test` | `{ key: string }` or `{ uri: string, line: number }` | Full test view + resolved step definitions + latest test/step states and error messages. Unknown key returns an MCP tool error. |
| `get_state` | `{}` | Same payload as `pepperoni://state` (useful for tool-only clients). |
| `run_tests` | `{ paths?: string[], names?: string[], tags?: string, testKeys?: string[], wait?: boolean, timeoutMs?: number }` | Starts via `RunController.start({ ...cliSelection, ...selection })`. `paths` accepts feature files/directories; `testKeys` converts to `uri:line` paths. Rejects if a run is already active. With `wait: true`, waits until finish or timeout and returns final state/summary; otherwise returns `{ runId, status: "running" }`. |
| `stop_tests` | `{}` | Calls `RunController.stop()`. Returns stopped/not-running state; error if no active run. |
| `wait_for_run` | `{ timeoutMs?: number }` | Waits for active run to finish (default timeout e.g. 60s), returns final `RunState` and `timedOut` flag. If idle, returns current state immediately. |
| `wait_for_tests_change` | `{ sinceTestsRevision: number, timeoutMs?: number }` | Waits for watcher/test-list revision to advance; returns new revision and state. Useful after editing files. |
| `get_failures` | `{}` | Convenience: failed/undefined/ambiguous tests with failing step message and definition locations. |
| `open_file` | `{ path: string, line?: number, column?: number }` | Optional editor action using the existing `openInEditor()` after project-root path validation. |
| `open_definition` | `{ key: string, stepIndex: number }` | Optional: opens resolved step definition file/line from `TestView.steps[stepIndex].definition`. |

Tool result conventions:

- Return human-readable text plus structured JSON content (the SDK's
  `content: [{ type: "text", text }, { type: "resource", resource: ... }]` or
  `structuredContent`).
- Include state revisions in every response so agents can detect staleness.
- Use MCP tool errors for invalid selections, unknown tests, already-running
  runs, and out-of-root file paths; never crash the server.

### Prompts (optional/future)

Not required for v1. Possible later: `run_failing_tests`,
`explain_current_failures`.

### Notifications (phase 2)

Once basic resources/tools work, subscribe agents to:
- `notifications/resources/updated` for `pepperoni://tests` and
  `pepperoni://state` when watcher/run events bump revisions;
- optionally `notifications/resources/list_changed` if resource templates are
  added/removed.

For v1, `wait_for_run` / `wait_for_tests_change` give agents polling-free waits
without requiring notification-client support.

## Shared backend refactor

To avoid duplicating `main.ts` closures, extract a `ProjectApp` service module
(or a small explicit context object) holding:

- `runner`, `language`, `selection`, `currentTests`;
- `runController`, `serverEvents$`;
- `listTests()`, `refreshProject()`, watcher startup;
- `testsRevision` / `runRevision`;
- helpers for selecting tests, waiting for run completion, waiting for tests
  revision changes.

`main.ts` then wires HTTP routes and SSE to this service, while
`src/mcp_server.ts` registers the same service's methods/resources with the MCP
SDK. This keeps UI and MCP behavior identical and makes MCP tests straightforward
without starting a webview.

Implementation files:

- `src/project_app.ts` — shared state/actions/service.
- `src/mcp_server.ts` — MCP server creation, resource/tool registration,
  `/mcp` request handler/transport.
- `main.ts` — create the service, start watcher, serve `/api/*` + SSE, start MCP
  listener (or mount `/mcp`).
- `src/mcp_types.ts` (optional) — shared response/selection schemas if needed.
- `MCP.md` — this document.

Dependencies:

- `@modelcontextprotocol/sdk` (official TypeScript SDK) and its required peer
  `zod` (pin versions in `deno.json`/`deno.lock`; regenerate `deps-hash.nix`
  with `deno task deps-hash`).
- The browser client bundle does not import MCP modules.

## Concurrency and lifecycle

- **Single active run**: `RunController` already rejects concurrent starts.
  `run_tests` and `stop_tests` share that lock with UI buttons and `/api/run`.
- **Stop semantics**: `stop_tests` uses the existing abort path; pending tests
  are settled as skipped and `runFinished` is emitted as stopped without raw
  process errors.
- **Watcher while running**: watcher continues updating the catalog and syncing
  stale result keys; MCP snapshots always read the current state. If a run is
  active, edits still refresh the tree and revisions; the active run's result
  keys remain keyed by `uri:line`.
- **Wait tools**: implement waits by subscribing to `serverEvents$`/run
  completion with a timeout timer and resolving on terminal status; do not busy
  poll. Always clean up subscriptions/timers.
- **Process lifetime**: MCP server lives as long as the desktop app process. On
  shutdown, close watcher, abort any active run, and stop HTTP listeners cleanly.

## Security

- Bind MCP to `127.0.0.1` only. Validate `Origin` on HTTP requests per MCP
  Streamable HTTP requirements; reject non-local origins with 403.
- Localhost endpoints can still be targeted by local web pages (DNS rebinding /
  CSRF-like requests). Require a per-process token (e.g. generated and placed in
  the discovery file / `PEPPERONI_MCP_TOKEN`, passed as bearer/header) or strict
  origin checks; document client configuration.
- `open_file` / `open_definition` must resolve paths under `runner.root` and
  reject path traversal and non-files, matching `/api/open` validation.
- Tools must not accept arbitrary commands; test execution is limited to the
  project's configured cucumber runner through `RunController`.
- Do not expose additional `Deno` permissions beyond those already needed by the
  desktop app (`--allow-read --allow-env --allow-net --allow-run --allow-sys`).

## Client configuration example

Streamable HTTP config for an agent host:

```json
{
  "mcpServers": {
    "pepperoni": {
      "type": "http",
      "url": "http://127.0.0.1:8788/mcp"
    }
  }
}
```

`--mcp-port` / `PEPPERONI_MCP_PORT` can change `8788`; discovery file exposes
the actual URL.

## Testing plan

1. **Unit/common**:
   - `ProjectApp` state snapshots and revision increments.
   - Selection parsing/conversion from `testKeys` / filters.
   - Tool input validation and path confinement.
2. **MCP protocol integration** (in-process SDK client or raw JSON-RPC):
   - `initialize` handshake, `tools/list`, `resources/list`, `resources/read`.
   - `get_state` / `list_tests` / `get_test` match `currentTests` and watcher
     updates.
   - `run_tests` starts a run; UI `/api/events` SSE and MCP `get_state`/`run`
     resource show the same runId/status/step errors; `stop_tests` stops it.
   - `wait_for_run` resolves on completion and timeout.
   - concurrent `run_tests` returns tool error matching UI 409 behavior.
   - file edit updates `testsRevision`, catalog resources, and clears stale
     results.
3. **Security tests**:
   - invalid `Origin` rejected;
   - `/api/open`/`open_file` rejects traversal/outside-root paths;
   - malformed JSON-RPC returns clean errors.
4. **Packaged app**:
   - `nix build .#demo`, launch, verify MCP listener reachable on
     `http://127.0.0.1:8788/mcp`, test via an MCP client.

## Implementation notes (v1)

Implemented in:

- `src/project_app.ts` — shared `ProjectApp` service holding the runner,
  `RunController`, `currentTests`, watcher, revisions, wait helpers, selection
  parsing, and validated editor opening.
- `src/mcp_server.ts` — MCP `McpServer` registration and stateless
  `WebStandardStreamableHTTPServerTransport` request handler.
- `main.ts` — serves `/mcp` on the UI server and a dedicated localhost MCP
  listener (`--mcp-port` or `PEPPERONI_MCP_PORT`, default `8788`).
- `tests/runner_test.ts` — integration test for initialize, tools/list,
  get_state, run_tests(wait), and UI state consistency.

v1 behavior and deviations from the proposal above:

- Transport is stateless Streamable HTTP with `enableJsonResponse: true`;
  each POST creates a fresh `McpServer` + Web-standard transport while reading
  the shared `ProjectApp` state. No MCP protocol session state is stored.
- Only `POST` is accepted by the MCP endpoint; `GET`/`DELETE` return 405.
- The resource template is `pepperoni://test/{key}` where `key` is
  `encodeURIComponent(uri + ":" + line)`.
- Optional bearer auth is enabled by setting `PEPPERONI_MCP_TOKEN`; the token
  must be sent as `Authorization: Bearer <token>`. Invalid/non-loopback `Origin`
  headers are rejected with 403.
- Discovery file writing is not implemented yet (it would require adding write
  permission); use the default port or configure `--mcp-port` /
  `PEPPERONI_MCP_PORT`. The URL is logged at startup.
- `stop_tests` requests abort and returns immediately; call `wait_for_run` or
  `get_state` if the agent needs the final stopped state.
- Implemented tools: `get_state`, `list_tests`, `get_test`, `get_failures`,
  `run_tests`, `stop_tests`, `wait_for_run`, `wait_for_tests_change`,
  `open_file`, `open_definition`.
- Implemented resources: `pepperoni://state`, `pepperoni://tests`,
  `pepperoni://run`, and the `pepperoni://test/{key}` template.
- MCP resource subscription notifications are deferred; agents can use
  `wait_for_run` and `wait_for_tests_change`.

## Open decisions before implementation

- Whether to expose MCP on a dedicated fixed port (recommended, default 8788)
  vs only on the ephemeral UI server port + discovery file.
- Whether `run_tests` defaults to waiting (`wait: true`) or returning immediately
  (`wait: false`). Recommend returning immediately with optional `wait`, since
  runs can be long and `wait_for_run` is explicit.
- Whether v1 needs MCP resource subscriptions/notifications or can ship with
  wait tools + resource reads and add subscriptions later.
- Token requirement vs origin-check-only for localhost MCP.
