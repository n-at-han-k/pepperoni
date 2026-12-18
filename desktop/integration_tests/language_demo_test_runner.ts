#!/usr/bin/env -S deno run -A
/**
 * Run the standalone demo projects in desktop/demo.
 *
 * Native mode (default) executes each project's own flake app and checks the
 * expected runner outcome. Runner mode exercises Pepperoni's language adapter
 * (config discovery, scenario listing, and runtime translation) against every
 * demo project; an unimplemented runtime fails the check.
 */
import type { Envelope } from "@cucumber/messages";
import path from "node:path";
import { languages } from "../languages/index.ts";
import { Runner } from "../runner.ts";
import { StepIndex } from "../src/step_index.ts";
import {
  DEMO_CASES,
  type AdapterRuntimeExpectation,
  type DemoCase,
} from "./language_demo_expectations.ts";

const DESKTOP_ROOT = path.resolve(import.meta.dirname!, "..");
const ANSI_ESCAPE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const decoder = new TextDecoder();

type Mode = "native" | "runner";

interface Options {
  mode: Mode;
  languages: string[];
  jobs: number;
  timeoutSeconds: number;
  verbose: boolean;
  list: boolean;
}

interface Result {
  language: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  failures: string[];
  output?: string;
}

function usage(): string {
  return `Usage:
  deno run -A integration_tests/language_demo_test_runner.ts [options] [language...]
  deno run -A integration_tests/language_demo_test_runner.ts --runner [options] [language...]

Modes:
  --native             run each demo/<language>/flake.nix app (default)
  --runner             test Pepperoni's language adapter against each demo

Options:
  -l, --language NAME  select language (repeatable or comma-separated)
  -j, --jobs N         parallel native runs (default 4)
      --timeout SEC    per-command timeout in seconds (default 900)
      --verbose        print captured output for passing checks
      --list           list demo cases and exit
  -h, --help           show this help`;
}

function parseOptions(args: string[]): Options {
  const options: Options = {
    mode: "native",
    languages: [],
    jobs: 4,
    timeoutSeconds: 900,
    verbose: false,
    list: false,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") continue;
    if (arg === "-h" || arg === "--help") {
      console.log(usage());
      Deno.exit(0);
    } else if (arg === "--native") {
      options.mode = "native";
    } else if (arg === "--runner") {
      options.mode = "runner";
    } else if (arg === "--verbose") {
      options.verbose = true;
    } else if (arg === "--list") {
      options.list = true;
    } else if (arg === "-j" || arg === "--jobs") {
      options.jobs = Number(args[++i]);
    } else if (arg.startsWith("--jobs=")) {
      options.jobs = Number(arg.slice("--jobs=".length));
    } else if (arg === "--timeout") {
      options.timeoutSeconds = Number(args[++i]);
    } else if (arg.startsWith("--timeout=")) {
      options.timeoutSeconds = Number(arg.slice("--timeout=".length));
    } else if (arg === "-l" || arg === "--language") {
      options.languages.push(args[++i] ?? "");
    } else if (arg.startsWith("--language=")) {
      options.languages.push(arg.slice("--language=".length));
    } else if (!arg.startsWith("-")) {
      options.languages.push(...arg.split(","));
    } else {
      throw new Error(`unknown option: ${arg}\n\n${usage()}`);
    }
  }
  if (!Number.isInteger(options.jobs) || options.jobs < 1) {
    throw new Error("--jobs must be a positive integer");
  }
  if (!Number.isFinite(options.timeoutSeconds) || options.timeoutSeconds <= 0) {
    throw new Error("--timeout must be a positive number of seconds");
  }
  options.languages = options.languages.map((name) => name.trim()).filter(Boolean);
  return options;
}

function selectCases(options: Options): DemoCase[] {
  if (options.languages.length === 0) return [...DEMO_CASES];

  const available = new Map(DEMO_CASES.map((demo) => [demo.language, demo]));
  const selected: DemoCase[] = [];
  for (const name of options.languages) {
    const demo = available.get(name);
    if (!demo) {
      throw new Error(
        `unknown demo language: ${name}\navailable: ${[...available.keys()].join(", ")}`,
      );
    }
    if (!selected.includes(demo)) selected.push(demo);
  }
  return selected;
}

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}

function formatDuration(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
}

function formatStatuses(statuses: Readonly<Record<string, number>>): string {
  return Object.entries(statuses)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => `${status}=${count}`)
    .join(" ");
}

function tail(text: string, lines = 80): string {
  const all = text.trimEnd().split(/\r?\n/);
  return all.slice(-lines).join("\n");
}

async function runNative(testCase: DemoCase, timeoutSeconds: number): Promise<Result> {
  const started = Date.now();
  const root = path.resolve(DESKTOP_ROOT, "demo", testCase.language);
  const child = new Deno.Command("nix", {
    args: ["run", "--no-write-lock-file", `path:${root}`],
    cwd: DESKTOP_ROOT,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill("SIGKILL");
    } catch {
      // already exited
    }
  }, timeoutSeconds * 1000);

  let output: Deno.CommandOutput;
  try {
    output = await child.output();
  } finally {
    clearTimeout(timer);
  }

  const stdout = decoder.decode(output.stdout);
  const stderr = decoder.decode(output.stderr);
  const combined = stripAnsi(stderr ? `${stdout}\n${stderr}` : stdout);
  const failures: string[] = [];
  if (timedOut) {
    failures.push(`timed out after ${timeoutSeconds}s`);
  } else if (testCase.native.exit === "zero" && output.code !== 0) {
    failures.push(`expected exit code 0, got ${output.code}`);
  } else if (testCase.native.exit === "nonzero" && output.code === 0) {
    failures.push("expected a non-zero exit code, got 0");
  }
  for (const expected of testCase.native.includes) {
    if (!combined.includes(expected)) {
      failures.push(`output did not include ${JSON.stringify(expected)}`);
    }
  }

  return {
    language: testCase.language,
    ok: failures.length === 0,
    durationMs: Date.now() - started,
    summary: `native exit ${output.code}`,
    failures,
    output: combined,
  };
}

function countStepStatuses(envelopes: readonly Envelope[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const envelope of envelopes) {
    const status = envelope.testStepFinished?.testStepResult.status;
    if (!status) continue;
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

function sameStatusCounts(
  actual: Readonly<Record<string, number>>,
  expected: Readonly<Record<string, number>>,
): boolean {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  return actualKeys.length === expectedKeys.length &&
    actualKeys.every((key, index) => key === expectedKeys[index] && actual[key] === expected[key]);
}

async function copyProject(source: string, destination: string): Promise<void> {
  const output = await new Deno.Command("cp", {
    args: ["-a", source, destination],
    stdout: "null",
    stderr: "piped",
  }).output();
  if (!output.success) {
    throw new Error(`cp failed (exit ${output.code}): ${decoder.decode(output.stderr).trim()}`);
  }
}

async function devShellEnv(demoRoot: string): Promise<Map<string, string>> {
  const output = await new Deno.Command("nix", {
    args: [
      "develop",
      "--no-write-lock-file",
      `path:${demoRoot}`,
      "--command",
      "printenv",
      "-0",
    ],
    cwd: DESKTOP_ROOT,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    throw new Error(
      `nix develop failed (exit ${output.code}): ${decoder.decode(output.stderr).trim()}`,
    );
  }
  const env = new Map<string, string>();
  for (const entry of decoder.decode(output.stdout).split("\0")) {
    const eq = entry.indexOf("=");
    if (eq > 0) env.set(entry.slice(0, eq), entry.slice(eq + 1));
  }
  // Shell bookkeeping that must not leak into the temp project copy.
  for (const key of ["PWD", "OLDPWD", "SHLVL", "_"]) env.delete(key);
  if (!env.get("PATH")) throw new Error(`nix develop returned an empty PATH for ${demoRoot}`);
  return env;
}

async function runSetupCommand(
  projectRoot: string,
  shellEnv: Map<string, string>,
  [command, ...args]: readonly [string, ...string[]],
): Promise<void> {
  const output = await new Deno.Command(command, {
    args,
    cwd: projectRoot,
    // The full devShell environment, not just PATH: native builds in setups
    // (e.g. CPAN XS modules) need the compiler flags nix develop exports.
    env: { ...Deno.env.toObject(), ...Object.fromEntries(shellEnv) },
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${output.code}):\n${
        tail(stripAnsi(decoder.decode(output.stderr) + "\n" + decoder.decode(output.stdout)), 30)
      }`,
    );
  }
}

async function runAdapterRuntime(
  testCase: DemoCase,
  expected: AdapterRuntimeExpectation,
): Promise<{ failures: string[]; summary: string; output: string }> {
  const failures: string[] = [];
  const demoRoot = path.resolve(DESKTOP_ROOT, "demo", testCase.language);
  let tempRoot: string | undefined;
  let previousPath: string | undefined;
  const messages: string[] = [];

  try {
    tempRoot = await Deno.makeTempDir({ prefix: `pepperoni-demo-${testCase.language}-` });
    const projectRoot = path.join(tempRoot, "project");
    await copyProject(demoRoot, projectRoot);
    const shellEnv = await devShellEnv(demoRoot);
    const shellPath = shellEnv.get("PATH") ?? "";
    for (const command of expected.setup ?? []) {
      await runSetupCommand(projectRoot, shellEnv, command);
    }

    previousPath = Deno.env.get("PATH");
    Deno.env.set("PATH", shellPath);
    try {
      const language = languages[testCase.language];
      const runner = await Runner.open(language, projectRoot);
      const listed = await runner.list();
      const firstPickle = listed.flatMap((envelope) => envelope.pickle ? [envelope.pickle] : [])[0];
      const envelopes: Envelope[] = [];
      const result = await runner.start({}, (envelope) => envelopes.push(envelope));
      if (result.success !== expected.success) {
        failures.push(`run result.success: expected ${expected.success}, got ${result.success}`);
      }
      const finished = envelopes.find((envelope) => envelope.testRunFinished)?.testRunFinished;
      if (finished?.message) messages.push(finished.message);
      if (finished?.exception?.message) messages.push(finished.exception.message);
      const cases = envelopes.filter((envelope) => envelope.testCaseFinished).length;
      if (cases !== expected.cases) {
        failures.push(`test cases: expected ${expected.cases}, got ${cases}`);
      }
      const statusCounts = countStepStatuses(envelopes);
      if (!sameStatusCounts(statusCounts, expected.stepStatuses)) {
        failures.push(
          `step statuses: expected { ${
            formatStatuses(expected.stepStatuses)
          } }, got { ${formatStatuses(statusCounts)} }`,
        );
      }
      for (const envelope of envelopes) {
        const result = envelope.testStepFinished?.testStepResult;
        if (!result) continue;
        if (result.message) messages.push(result.message);
        if (result.exception?.message) messages.push(result.exception.message);
      }
      const messageText = messages.join("\n");
      for (const expectedText of expected.includes ?? []) {
        if (!messageText.includes(expectedText)) {
          failures.push(`failure messages did not include ${JSON.stringify(expectedText)}`);
        }
      }
      // The same selection contract for every adapter: submit only the
      // first listed scenario and require exactly that scenario to run.
      if (expected.selected) {
        if (!firstPickle) {
          failures.push("selected run: no tests listed to select from");
        } else {
          const location = `${firstPickle.uri}:${firstPickle.location?.line ?? 0}`;
          const selectedEnvelopes: Envelope[] = [];
          const selectedResult = await runner.start({ paths: [location] }, (envelope) =>
            selectedEnvelopes.push(envelope)
          );
          if (selectedResult.success !== expected.selected.success) {
            failures.push(
              `selected run (${location}) result.success: expected ${expected.selected.success}, got ${selectedResult.success}`,
            );
          }
          const selectedCases = selectedEnvelopes.filter((envelope) =>
            envelope.testCaseFinished
          ).length;
          if (selectedCases !== 1) {
            failures.push(`selected test cases: expected 1, got ${selectedCases}`);
          }
          const selectedStatuses = countStepStatuses(selectedEnvelopes);
          if (!sameStatusCounts(selectedStatuses, expected.selected.stepStatuses)) {
            failures.push(
              `selected step statuses (${location}): expected { ${
                formatStatuses(expected.selected.stepStatuses)
              } }, got { ${formatStatuses(selectedStatuses)} }`,
            );
          }
          for (const envelope of selectedEnvelopes) {
            const result = envelope.testStepFinished?.testStepResult;
            if (result?.message) messages.push(result.message);
            if (result?.exception?.message) messages.push(result.exception.message);
          }
        }
      }
      return {
        failures,
        summary: `${cases} cases (${formatStatuses(statusCounts)})`,
        output: messageText,
      };
    } finally {
      if (previousPath === undefined) Deno.env.delete("PATH");
      else Deno.env.set("PATH", previousPath);
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    return { failures, summary: "runtime error", output: messages.join("\n") };
  } finally {
    if (tempRoot) {
      try {
        await Deno.remove(tempRoot, { recursive: true });
      } catch {
        // best effort cleanup
      }
    }
  }
}

async function runAdapterCheck(testCase: DemoCase): Promise<Result> {
  const expected = testCase.adapter;
  const started = Date.now();
  const root = path.resolve(DESKTOP_ROOT, "demo", testCase.language);
  const failures: string[] = [];
  const notes: string[] = [];
  let output = "";

  try {
    const language = languages[testCase.language];
    if (!language) throw new Error(`adapter ${testCase.language} is not registered`);

    const configFile = await language.findConfig(root);
    if (!configFile) {
      failures.push(`no config found (expected ${expected.config})`);
    } else {
      const relative = path.relative(root, configFile);
      if (relative !== expected.config) {
        failures.push(`config: expected ${expected.config}, got ${relative}`);
      }
    }

    const runner = await Runner.open(language, root);
    const paths = [...runner.configuration.sources.paths];
    if (JSON.stringify(paths) !== JSON.stringify(expected.paths)) {
      failures.push(
        `paths: expected ${JSON.stringify(expected.paths)}, got ${JSON.stringify(paths)}`,
      );
    }

    const envelopes = await runner.list();
    const pickles = envelopes.flatMap((envelope) => envelope.pickle ? [envelope.pickle] : []);
    if (pickles.length !== expected.scenarios) {
      failures.push(`scenarios: expected ${expected.scenarios}, got ${pickles.length}`);
    }
    notes.push(`${pickles.length} scenarios`);

    const expectedDefinitions = Object.keys(expected.definitions);
    if (expectedDefinitions.length > 0) {
      const index = await StepIndex.open(root, testCase.language);
      const seen = new Set<string>();
      for (const pickle of pickles) {
        for (const step of pickle.steps) {
          const definition = expected.definitions[step.text];
          if (!definition) {
            failures.push(`no expected definition for step ${JSON.stringify(step.text)}`);
            continue;
          }
          const actual = index.find(step.text);
          if (!actual) {
            failures.push(`step ${JSON.stringify(step.text)} did not resolve a definition`);
            continue;
          }
          if (actual.uri !== definition.uri || actual.line !== definition.line) {
            failures.push(
              `definition for ${JSON.stringify(step.text)}: expected ${definition.uri}:${definition.line}, got ${actual.uri}:${actual.line}`,
            );
          }
          seen.add(step.text);
        }
      }
      for (const text of expectedDefinitions) {
        if (!seen.has(text)) {
          failures.push(`expected step ${JSON.stringify(text)} was not present in the listed tests`);
        }
      }
      notes.push(`${seen.size} definitions`);
    } else {
      notes.push("definitions unsupported by language-service");
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }

  const runtime = await runAdapterRuntime(testCase, expected.run);
  failures.push(...runtime.failures);
  notes.push(`runtime: ${runtime.summary}`);
  output = runtime.output;

  return {
    language: testCase.language,
    ok: failures.length === 0,
    durationMs: Date.now() - started,
    summary: notes.join(", "),
    failures,
    output,
  };
}

function report(results: Result[], verbose: boolean, showResults: boolean): void {
  if (showResults) {
    for (const result of results) {
      const mark = result.ok ? "ok " : "FAIL";
      console.log(
        `${mark} ${result.language.padEnd(12)} ${result.summary} (${formatDuration(result.durationMs)})`,
      );
    }
  }
  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0) {
    console.log("");
    for (const failure of failures) {
      console.log(`--- ${failure.language} ---`);
      for (const message of failure.failures) console.log(`  ${message}`);
      if (failure.output?.trim()) {
        console.log("  output:");
        console.log(tail(stripAnsi(failure.output), 60).split("\n").map((line) => `    ${line}`).join("\n"));
      }
    }
  }
  if (verbose) {
    for (const result of results) {
      if (!result.ok || !result.output?.trim()) continue;
      console.log(`\n--- ${result.language} output ---`);
      console.log(tail(stripAnsi(result.output), 40));
    }
  }
  const failed = failures.length;
  const passed = results.length - failed;
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
}

async function runNativeAll(cases: DemoCase[], options: Options): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  let completed = 0;
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= cases.length) return;
      const testCase = cases[index];
      const result = await runNative(testCase, options.timeoutSeconds);
      completed++;
      console.log(
        `[${completed}/${cases.length}] ${result.ok ? "ok" : "FAIL"} ${testCase.language} (${formatDuration(result.durationMs)})`,
      );
      results.push(result);
    }
  };
  const workers = Array.from(
    { length: Math.min(options.jobs, cases.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results.sort((a, b) => a.language.localeCompare(b.language));
}

async function main(): Promise<void> {
  let options: Options;
  try {
    options = parseOptions(Deno.args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(2);
  }

  if (options.list) {
    for (const demo of DEMO_CASES) {
      console.log(`${demo.language.padEnd(12)} adapter + runtime`);
    }
    return;
  }

  let cases: DemoCase[];
  try {
    cases = selectCases(options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(2);
  }
  if (cases.length === 0) {
    console.error("no demo projects selected");
    Deno.exit(2);
  }

  let results: Result[];
  if (options.mode === "native") {
    results = await runNativeAll(cases, options);
  } else {
    results = [];
    // Sequential because each runtime check temporarily swaps PATH to the
    // demo's devShell environment for the in-process Runner.
    for (const testCase of cases) {
      results.push(await runAdapterCheck(testCase));
    }
  }

  console.log("");
  report(results, options.verbose, options.mode === "runner");
  if (results.some((result) => !result.ok)) Deno.exit(1);
}

if (import.meta.main) await main();
