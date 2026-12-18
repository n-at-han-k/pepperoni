/**
 * Tests for the BUGS.md items about processes, listing and option forwarding:
 *   - BUG 7: stop() must not leave child/grandchild processes running
 *   - BUG 8: list() returns gherkinDocument / pickle / parseError envelopes
 *   - main.ts: SIGTERM stops the run; --list errors show uri:line
 *   - runtime options (dryRun, failFast, retry, strict) reach the child runner
 *
 * External tools are replaced with shell scripts put first on PATH, so
 * nothing here needs go, ruby or node installed. POSIX only.
 */
import { assert, assertEquals } from "jsr:@std/assert";
import path from "node:path";
import type { Envelope } from "@cucumber/messages";
import { go } from "../languages/go.ts";
import { javascript } from "../languages/javascript.ts";
import { ruby } from "../languages/ruby.ts";
import type { Language } from "../languages/index.ts";
import { sourcesConfiguration } from "../languages/support/config.ts";
import { spawn } from "../languages/support/process.ts";
import { Runner } from "../runner.ts";

const posix = Deno.build.os !== "windows";
const linux = Deno.build.os === "linux";
const MAIN = path.join(import.meta.dirname!, "..", "main.ts");

async function tempDir(): Promise<string> {
  return await Deno.makeTempDir({ prefix: "pepperoni-bug-" });
}

async function write(file: string, contents: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), { recursive: true });
  await Deno.writeTextFile(file, contents);
}

/** Write an executable `name` shell script into a fresh bin dir; returns the dir. */
async function fakeBin(name: string, script: string): Promise<string> {
  const bin = await tempDir();
  const file = path.join(bin, name);
  await Deno.writeTextFile(file, `#!/bin/sh\n${script}`);
  await Deno.chmod(file, 0o755);
  return bin;
}

/** A godog project with one passing-looking scenario. */
async function goProject(): Promise<string> {
  const dir = await tempDir();
  await write(path.join(dir, "go.mod"), "module example\n\nrequire github.com/cucumber/godog v0.12.0\n");
  await write(
    path.join(dir, "features/hello.feature"),
    "Feature: Hello\n  Scenario: World\n    Given a step\n",
  );
  return dir;
}

async function withPath<T>(binDir: string, fn: () => Promise<T>): Promise<T> {
  const old = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${binDir}:${old}`);
  try {
    return await fn();
  } finally {
    Deno.env.set("PATH", old);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for `file` to hold a pid. */
async function readPid(file: string, timeoutMs = 20_000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const pid = Number((await Deno.readTextFile(file)).trim());
      if (pid > 0) return pid;
    } catch {
      // not written yet
    }
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${file}`);
}

/** Running (not dead, not a zombie). Linux: reads /proc. */
function alive(pid: number): boolean {
  try {
    const stat = Deno.readTextFileSync(`/proc/${pid}/stat`);
    const state = stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
    return state !== "Z" && state !== "X";
  } catch {
    return false;
  }
}

/** True once `pid` is gone, false if it is still running after `timeoutMs`. */
async function dies(pid: number, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await sleep(50);
  }
  return !alive(pid);
}

function kill(pid: number | undefined) {
  if (!pid) return;
  try {
    Deno.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/** Settles with the promise's value, or "timeout". */
function within<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<"timeout">((r) => timer = setTimeout(() => r("timeout"), ms)),
  ]);
}

// ---------------------------------------------------------------------------
// BUG 7: stop() may leave child processes running
// ---------------------------------------------------------------------------

Deno.test({
  name: "process: aborting spawn() also kills grandchildren",
  ignore: !linux,
  async fn() {
    const dir = await tempDir();
    const pidFile = path.join(dir, "grandchild.pid");
    // Like `npx` -> node or `go test` -> test binary: a wrapper with a long-running child.
    const bin = await fakeBin(
      "wrapper",
      `sleep 60 >/dev/null 2>&1 </dev/null &\necho $! > "$PIDFILE"\nwait\n`,
    );

    const abort = new AbortController();
    const child = spawn(path.join(bin, "wrapper"), [], dir, abort.signal, { PIDFILE: pidFile });
    let grandchild: number | undefined;
    try {
      grandchild = await readPid(pidFile);
      assert(alive(grandchild), "grandchild should be running before abort");

      abort.abort();
      await child.status.catch(() => {});

      assert(await dies(grandchild), `grandchild ${grandchild} still running after abort`);
    } finally {
      kill(grandchild);
      await child.status.catch(() => {});
    }
  },
});

Deno.test({
  name: "runner: stop() ends the run and kills the test process tree",
  ignore: !linux,
  async fn() {
    const dir = await goProject();
    const pidFile = path.join(dir, "grandchild.pid");
    // `go test` builds and runs a test binary; the binary is the grandchild.
    // It keeps the stdout pipe open, as a real test binary would.
    const bin = await fakeBin(
      "go",
      `sleep 60 &\necho $! > "${pidFile}"\nwait\n`,
    );

    const runner = await Runner.open(go, dir);
    let grandchild: number | undefined;
    await withPath(bin, async () => {
      const run = runner.start({}, () => {});
      try {
        grandchild = await readPid(pidFile);
        runner.stop();

        const result = await within(run.catch((e) => ({ success: false, error: e })), 5_000);
        assert(result !== "timeout", "start() should settle after stop()");
        assertEquals(result.success, false);
        assert(await dies(grandchild), `test process ${grandchild} still running after stop()`);
      } finally {
        kill(grandchild);
        await run.catch(() => {});
      }
    });
  },
});

// ---------------------------------------------------------------------------
// BUG 8: list() lacks data needed to display tests
// ---------------------------------------------------------------------------

/** runner.list(), which should return the gherkin/pickle envelopes themselves. */
async function listEnvelopes(runner: Runner, selection = {}): Promise<Envelope[]> {
  const result: unknown = await runner.list(selection);
  assert(Array.isArray(result), `list() should return Envelope[], got keys: ${Object.keys(result as object)}`);
  return result as Envelope[];
}

const LIST_FEATURE = `@smoke
Feature: Basket
  A shopping basket.

  Background:
    Given an empty basket

  Scenario: Add one
    When I add 1 apple
    Then the basket has 1 item

  Scenario Outline: Add many
    When I add <n> apples
    Then the basket has <n> items

    Examples:
      | n |
      | 2 |
      | 3 |
`;

Deno.test("runner: list() returns gherkinDocument and pickle envelopes", async () => {
  const dir = await goProject();
  await write(path.join(dir, "features/basket.feature"), LIST_FEATURE);

  const runner = await Runner.open(go, dir);
  const envelopes = await listEnvelopes(runner);

  const doc = envelopes.find((e) => e.gherkinDocument?.uri === "features/basket.feature")?.gherkinDocument;
  assert(doc, "a gherkinDocument envelope per feature file");
  assertEquals(doc.feature?.name, "Basket");
  assertEquals(doc.feature?.description.trim(), "A shopping basket.");
  assert(doc.feature?.children.some((c) => c.background), "the document keeps its Background");
  assert(
    doc.feature?.children.some((c) => c.scenario?.examples.length),
    "the document keeps the Scenario Outline's Examples",
  );

  const pickles = envelopes.flatMap((e) => e.pickle ? [e.pickle] : [])
    .filter((p) => p.uri === "features/basket.feature");
  assertEquals(pickles.map((p) => p.name), ["Add one", "Add many", "Add many"]);

  // Background steps are included and outline placeholders are filled in.
  assertEquals(pickles[0].steps.map((s) => s.text), ["an empty basket", "I add 1 apple", "the basket has 1 item"]);
  assertEquals(pickles[1].steps.map((s) => s.text), ["an empty basket", "I add 2 apples", "the basket has 2 items"]);
  assertEquals(pickles[2].steps.map((s) => s.text), ["an empty basket", "I add 3 apples", "the basket has 3 items"]);
  for (const p of pickles) assertEquals(p.tags.map((t) => t.name), ["@smoke"]);

  // Each pickle points back into its document.
  const ids = new Set<string>();
  const collect = (node: unknown) => {
    if (node && typeof node === "object") {
      const id = (node as { id?: unknown }).id;
      if (typeof id === "string") ids.add(id);
      Object.values(node).forEach(collect);
    }
  };
  collect(doc);
  for (const p of pickles) for (const id of p.astNodeIds) assert(ids.has(id), `astNodeId ${id} is in the document`);
});

Deno.test("runner: list() respects the selection", async () => {
  const dir = await goProject();
  await write(path.join(dir, "features/basket.feature"), LIST_FEATURE);

  const runner = await Runner.open(go, dir);
  const envelopes = await listEnvelopes(runner, { names: ["Add one"] });
  const pickles = envelopes.flatMap((e) => e.pickle ? [e.pickle] : []);
  assertEquals(pickles.map((p) => p.name), ["Add one"]);
});

Deno.test("runner: list() reports parse errors as parseError envelopes with uri and line", async () => {
  const dir = await goProject();
  await write(
    path.join(dir, "features/bad.feature"),
    "Feature: Bad\n  Scenario: s\n    Given a step\n  this line is not gherkin\n",
  );

  const runner = await Runner.open(go, dir);
  const envelopes = await listEnvelopes(runner);
  const error = envelopes.find((e) => e.parseError)?.parseError;
  assert(error, "a parseError envelope for the broken file");
  assertEquals(error.source.uri, "features/bad.feature");
  assertEquals(error.source.location?.line, 4);

  // the good file is still listed
  assert(envelopes.some((e) => e.pickle?.uri === "features/hello.feature"));
});

// ---------------------------------------------------------------------------
// main.ts: the desktop HTTP server
// ---------------------------------------------------------------------------

function main(args: string[], env: Record<string, string>) {
  return new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", MAIN, ...args],
    cwd: path.dirname(MAIN),
    env,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  });
}

/** A free localhost port. */
async function freePort(): Promise<number> {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  listener.close();
  return port;
}

/** Poll until the server on `port` answers, or fail. */
async function waitForServer(port: number, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      await res.body?.cancel();
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`server on ${port} did not start`);
}

Deno.test({
  name: "main: SIGTERM shuts the server down",
  ignore: !linux,
  async fn() {
    const dir = await goProject();
    const port = await freePort();
    const proc = main(["--language", "go", "--root", dir], { PORT: String(port) }).spawn();
    try {
      await waitForServer(port);
      proc.kill("SIGTERM");

      const status = await within(proc.status, 5_000);
      assert(status !== "timeout", "main.ts should exit after SIGTERM");
    } finally {
      try {
        proc.kill("SIGKILL");
      } catch {
        // exited
      }
      await proc.output().catch(() => {});
    }
  },
});

Deno.test({
  name: "main: serves the test list over HTTP despite a parse error",
  ignore: !posix,
  async fn() {
    const dir = await goProject();
    await write(
      path.join(dir, "features/bad.feature"),
      "Feature: Bad\n  Scenario: s\n    Given a step\n  this line is not gherkin\n",
    );
    const port = await freePort();
    const proc = main(["--language", "go", "--root", dir], { PORT: String(port) }).spawn();
    try {
      await waitForServer(port);

      const res = await fetch(`http://127.0.0.1:${port}/api/tests`);
      assertEquals(res.status, 200);
      const tests = await res.json() as { uri: string }[];
      assert(
        tests.some((t) => t.uri === "features/hello.feature"),
        "the valid feature is still listed",
      );
    } finally {
      try {
        proc.kill("SIGKILL");
      } catch {
        // exited
      }
      await proc.output().catch(() => {});
    }
  },
});

Deno.test({
  name: "main: MCP endpoint exposes live tests state and runs tests",
  ignore: !posix,
  async fn() {
    const dir = await goProject();
    const bin = await fakeBin(
      "go",
      `echo '{"event":"TestCaseStarted","location":"features/hello.feature:2"}'
echo '{"event":"TestStepFinished","location":"features/hello.feature:3","status":"passed"}'
echo '{"event":"TestCaseFinished","location":"features/hello.feature:2"}'
echo '{"event":"TestRunFinished","status":"passed"}'
`,
    );
    const port = await freePort();
    const mcpPort = await freePort();
    const oldPath = Deno.env.get("PATH") ?? "";
    Deno.env.set("PATH", `${bin}:${oldPath}`);
    const proc = main(["--language", "go", "--root", dir], {
      PORT: String(port),
      PEPPERONI_MCP_PORT: String(mcpPort),
    }).spawn();
    const mcp = async (body: unknown) => {
      const res = await fetch(`http://127.0.0.1:${mcpPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      });
      assertEquals(res.status, 200);
      return await res.json() as { result?: { content?: { text?: string }[] } };
    };
    try {
      await waitForServer(port);
      await waitForServer(mcpPort);

      const initialized = await mcp({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0" },
        },
      });
      assert(initialized.result, "initialize should return a result");

      const tools = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      assert(
        JSON.stringify(tools).includes('"name":"run_tests"'),
        "tools/list should include run_tests",
      );

      const state = await mcp({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_state", arguments: {} },
      });
      const stateJson = JSON.parse(state.result!.content![0].text!);
      assertEquals(stateJson.testsCount, 1);
      assertEquals(stateJson.run.status, "idle");

      const run = await mcp({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "run_tests", arguments: { wait: true } },
      });
      const runJson = JSON.parse(run.result!.content![0].text!);
      assertEquals(runJson.timedOut, false);
      assertEquals(runJson.state.status, "passed");
      assertEquals(runJson.state.tests["features/hello.feature:2"].status, "passed");

      const uiTests = await (await fetch(`http://127.0.0.1:${port}/api/tests`)).json() as unknown[];
      assertEquals(uiTests.length, 1);
    } finally {
      Deno.env.set("PATH", oldPath);
      try {
        proc.kill("SIGKILL");
      } catch {
        // exited
      }
      await proc.output().catch(() => {});
    }
  },
});

// ---------------------------------------------------------------------------
// Runtime options reach the child runner
// ---------------------------------------------------------------------------

/** Run `language`'s runtime for every pickle in `dir` with `options`; returns the child's argv. */
async function childArgs(
  language: Language,
  dir: string,
  tool: string,
  options: Record<string, unknown>,
): Promise<string[]> {
  const argsFile = path.join(dir, "args.txt");
  // Prints one arg per line, then a minimal message stream (godog ignores it).
  const bin = await fakeBin(
    tool,
    `for a in "$@"; do printf '%s\\n' "$a"; done > "${argsFile}"
echo '{"testRunStarted":{"timestamp":{"seconds":0,"nanos":0}}}'
echo '{"testRunFinished":{"success":true,"timestamp":{"seconds":0,"nanos":0}}}'
`,
  );

  // Built directly (not via the language's config file) so config-loading bugs don't mask this.
  const base = await sourcesConfiguration(dir, ["features"]);
  const configuration = { ...base, runtime: { ...base.runtime, ...options } };
  const { runCucumber } = await import("@cucumber/cucumber/api");
  const { Writable } = await import("node:stream");
  await withPath(bin, () =>
    runCucumber(
      {
        ...configuration,
        formats: { stdout: "summary", files: {}, publish: false, options: {} },
        externalRuntime: language.runtime(dir, new AbortController().signal),
      },
      { cwd: dir, stdout: new Writable({ write: (_c, _e, done) => done() }) },
    )
  );
  return (await Deno.readTextFile(argsFile)).split("\n").filter(Boolean);
}

const RUNTIME_OPTIONS = { dryRun: true, failFast: true, retry: 2, strict: false };

function assertFlag(args: string[], ...flag: string[]) {
  const i = args.indexOf(flag[0]);
  assert(i >= 0, `expected ${flag.join(" ")} in: ${args.join(" ")}`);
  assertEquals(args.slice(i, i + flag.length), flag);
}

Deno.test({
  name: "ruby: runtime options are forwarded to cucumber",
  ignore: !posix,
  async fn() {
    const dir = await tempDir();
    await write(path.join(dir, "cucumber.yml"), "default: features\n");
    await write(path.join(dir, "features/a.feature"), "Feature: a\n  Scenario: s\n    Given a step\n");

    const args = await childArgs(ruby, dir, "cucumber", RUNTIME_OPTIONS);
    assertFlag(args, "--dry-run");
    assertFlag(args, "--fail-fast");
    assertFlag(args, "--retry", "2");
    assertFlag(args, "--no-strict");
  },
});

Deno.test({
  name: "javascript: runtime options are forwarded to cucumber-js",
  ignore: !posix,
  async fn() {
    const dir = await tempDir();
    await write(path.join(dir, "cucumber.json"), JSON.stringify({ default: { paths: ["features"] } }));
    await write(path.join(dir, "features/a.feature"), "Feature: a\n  Scenario: s\n    Given a step\n");

    const args = await childArgs(javascript, dir, "npx", RUNTIME_OPTIONS);
    assertFlag(args, "--dry-run");
    assertFlag(args, "--fail-fast");
    assertFlag(args, "--retry", "2");
    assertFlag(args, "--no-strict");
  },
});

Deno.test({
  name: "go: failFast is forwarded to godog as --godog.stop-on-failure",
  ignore: !posix,
  async fn() {
    // godog has no dry-run or retry flags; strict is applied on our side.
    const dir = await goProject();
    const args = await childArgs(go, dir, "go", { failFast: true });
    assert(
      args.some((a) => a === "--godog.stop-on-failure" || a === "--godog.stop-on-failure=true"),
      `expected --godog.stop-on-failure in: ${args.join(" ")}`,
    );
  },
});

// ---------------------------------------------------------------------------
// javascript: running one scenario must not execute the whole catalogue
// ---------------------------------------------------------------------------

Deno.test({
  name: "javascript: running one selected scenario does not execute unselected features",
  ignore: !posix,
  async fn() {
    // Inside the repo (like saveResultsProject) so the real cucumber-js in
    // desktop/node_modules can be reused instead of downloading anything.
    const base = await Deno.makeTempDir({ prefix: "pepperoni-js-selection-", dir: import.meta.dirname! });
    const root = path.join(base, "project");
    const marker = path.join(base, "executed.txt");
    try {
      const desktopRoot = path.join(import.meta.dirname!, "..");
      await Deno.mkdir(path.join(root, "node_modules", ".bin"), { recursive: true });
      await Deno.mkdir(path.join(root, "node_modules", "@cucumber"), { recursive: true });
      await Deno.symlink(
        path.join(desktopRoot, "node_modules", "@cucumber", "cucumber"),
        path.join(root, "node_modules", "@cucumber", "cucumber"),
      );
      await Deno.symlink(
        "../@cucumber/cucumber/bin/cucumber.js",
        path.join(root, "node_modules", ".bin", "cucumber-js"),
      );

      // The config paths glob covers every feature in the project, exactly
      // like a real project's cucumber.json.
      await write(
        path.join(root, "cucumber.json"),
        JSON.stringify({ default: { paths: ["features/**/*.feature"] } }),
      );
      await write(
        path.join(root, "features", "selected.feature"),
        'Feature: Selected\n\n  Scenario: the selected scenario\n    Given "selected" runs\n\n  Scenario: a sibling in the same file\n    Given "sibling" runs\n',
      );
      await write(
        path.join(root, "features", "other.feature"),
        'Feature: Other\n\n  Scenario: an unselected scenario in another file\n    Given "other" runs\n',
      );
      await write(
        path.join(root, "features", "step_definitions", "steps.js"),
        `const fs = require("node:fs");
const { Given } = require("@cucumber/cucumber");
Given("{string} runs", (name) => fs.appendFileSync(${JSON.stringify(marker)}, name + "\\n"));
`,
      );

      const runner = await Runner.open(javascript, root);

      // Control: the catalogue really contains all three scenarios, so a
      // marker assertion cannot pass vacuously on a broken project.
      const catalogued = (await runner.list()).flatMap((e) => e.pickle ? [e.pickle] : []);
      assertEquals(catalogued.map((p) => p.name).sort(), [
        "a sibling in the same file",
        "an unselected scenario in another file",
        "the selected scenario",
      ]);

      // The ▶ button on one test in the UI sends exactly this selection.
      const envelopes: Envelope[] = [];
      const result = await runner.start(
        { paths: ["features/selected.feature:3"] },
        (envelope) => envelopes.push(envelope),
      );
      assertEquals(result.success, true, "the selected scenario should pass");

      // Envelopes cannot prove what ran: messages_runtime drops test cases
      // outside the selection, so the run looks single-test even when the
      // child executed more. Only the step definitions know the truth, so
      // they record every scenario they actually execute.
      const executed = (await Deno.readTextFile(marker)).split("\n").filter(Boolean);
      assertEquals(
        executed,
        ["selected"],
        "only the clicked scenario should execute, got: " + executed.join(", "),
      );
    } finally {
      await Deno.remove(base, { recursive: true }).catch(() => {});
    }
  },
});
