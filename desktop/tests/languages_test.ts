import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert";
import path from "node:path";
import type { Envelope, Pickle } from "@cucumber/messages";
import { go } from "../languages/go.ts";
import { languages } from "../languages/index.ts";
import { javascript } from "../languages/javascript.ts";
import { ruby } from "../languages/ruby.ts";
import { messagesRuntime } from "../languages/support/messages_runtime.ts";
import { StepIndex } from "../src/step_index.ts";

async function tempDir(): Promise<string> {
  return await Deno.makeTempDir({ prefix: "pepperoni-bug-" });
}

async function write(file: string, contents: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), { recursive: true });
  await Deno.writeTextFile(file, contents);
}

async function fakeGo(events: unknown[]): Promise<string> {
  const bin = await tempDir();
  const script = path.join(bin, "go");
  const lines = events.map((e) => JSON.stringify(e)).join("\n");
  await Deno.writeTextFile(
    script,
    `#!/bin/sh\ncat <<'JSON'\n${lines}\nJSON\n`,
  );
  await Deno.chmod(script, 0o755);
  return bin;
}

function runGo(
  root: string,
  binDir: string,
  pickles: Array<{ uri: string; line: number; id: string; stepId: string; stepLine: number; stepText: string }>,
) {
  const oldPath = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${binDir}:${oldPath}`);
  const sourcedPickles = pickles.map((p) => ({
    gherkinDocument: {
      uri: p.uri,
      feature: {
        location: { line: 1, column: 1 },
        children: [
          {
            scenario: {
              id: `scenario-${p.id}`,
              location: { line: p.line, column: 3 },
              steps: [
                {
                  id: `ast-step-${p.id}`,
                  location: { line: p.stepLine, column: 5 },
                  keyword: "Given ",
                  text: p.stepText,
                },
              ],
            },
          },
        ],
      },
    },
    pickle: {
      id: p.id,
      uri: p.uri,
      name: "scenario",
      language: "en",
      steps: [{ id: p.stepId, astNodeIds: [`ast-step-${p.id}`], text: p.stepText }],
      tags: [],
      astNodeIds: [`scenario-${p.id}`],
    } as unknown as Pickle,
    location: { line: p.line, column: 3 },
  }));

  const envelopes: Envelope[] = [];
  const eventBroadcaster = { emit: (_: "envelope", e: Envelope) => envelopes.push(e) };
  const runtime = go.runtime(root, new AbortController().signal);
  return {
    envelopes,
    async run() {
      const external = await runtime.create({
        eventBroadcaster: eventBroadcaster as never,
        newId: (() => {
          let n = 0;
          return () => `id-${++n}`;
        }) as never,
        testRunStartedId: "run-1",
        options: { strict: false } as never,
        environment: {} as never,
        sourcedPickles: sourcedPickles as never,
      });
      try {
        return await external.run();
      } finally {
        Deno.env.set("PATH", oldPath);
      }
    },
  };
}

Deno.test("javascript: loadConfiguration accepts the absolute config path from findConfig", async () => {
  const dir = await tempDir();
  await write(
    path.join(dir, "cucumber.json"),
    JSON.stringify({ default: { paths: ["features"] } }),
  );
  await Deno.mkdir(path.join(dir, "features"), { recursive: true });
  await write(
    path.join(dir, "features/a.feature"),
    "Feature: a\n  Scenario: s\n    Given a step\n",
  );

  const configFile = await javascript.findConfig(dir);
  assert(configFile, "config file should be found");
  assert(path.isAbsolute(configFile), "findConfig returns an absolute path");

  // This should load the config without doubling the path.
  const config = await javascript.loadConfiguration(dir, configFile);
  assertEquals(config.sources.paths, ["features"]);
});

Deno.test("ruby: loadConfiguration shell-tokenizes quoted default profile arguments", async () => {
  const dir = await tempDir();
  await write(path.join(dir, "cucumber.yml"), `default: --tags "not @jruby" features\n`);

  const configFile = await ruby.findConfig(dir);
  const config = await ruby.loadConfiguration(dir, configFile!);

  assertEquals(config.sources.tagExpression, "(not @jruby)");
  assertEquals(config.sources.paths, ["features"]);
});

Deno.test("ruby: loadConfiguration accepts an array default profile", async () => {
  const dir = await tempDir();
  await write(
    path.join(dir, "cucumber.yml"),
    `default:\n  - --tags\n  - "not @jruby"\n  - features\n`,
  );

  const configFile = await ruby.findConfig(dir);
  const config = await ruby.loadConfiguration(dir, configFile!);

  assertEquals(config.sources.tagExpression, "(not @jruby)");
  assertEquals(config.sources.paths, ["features"]);
});

Deno.test("ruby: loadConfiguration parses --tags=... in the default profile", async () => {
  const dir = await tempDir();
  await write(path.join(dir, "cucumber.yml"), `default: --tags="not @jruby" features\n`);

  const configFile = await ruby.findConfig(dir);
  const config = await ruby.loadConfiguration(dir, configFile!);

  assertEquals(config.sources.tagExpression, "(not @jruby)");
  assertEquals(config.sources.paths, ["features"]);
});

Deno.test("go: runtime matches godog file:line:line event locations to selected pickles", async () => {
  const dir = await tempDir();
  await write(path.join(dir, "go.mod"), "module example\n\nrequire github.com/cucumber/godog v0.12.0\n");
  await write(
    path.join(dir, "features/hello.feature"),
    "Feature: Hello\n  Scenario: World\n    Given a step\n",
  );

  // Godog rewrites locations to file:line:line when given a file:line path.
  const bin = await fakeGo([
    { event: "TestRunStarted", version: "0.1.0", timestamp: 1000, suites: 1 },
    { event: "TestCaseStarted", location: "features/hello.feature:2:2", timestamp: 1001 },
    { event: "TestStepStarted", location: "features/hello.feature:3", timestamp: 1002 },
    { event: "TestStepFinished", location: "features/hello.feature:3", timestamp: 1003, status: "passed" },
    { event: "TestCaseFinished", location: "features/hello.feature:2:2", timestamp: 1004 },
    { event: "TestRunFinished", status: "passed", timestamp: 1005 },
  ]);

  const { envelopes, run } = runGo(dir, bin, [
    { uri: "features/hello.feature", line: 2, id: "pickle-1", stepId: "pickle-step-1", stepLine: 3, stepText: "a step" },
  ]);
  const result = await run();

  const started = envelopes.filter((e) => e.testCaseStarted);
  const finished = envelopes.filter((e) => e.testCaseFinished);
  const steps = envelopes.filter((e) => e.testStepFinished);

  // The selected case was executed by godog; we should observe its results.
  assertEquals(started.length, 1, "testCaseStarted should be emitted for the matched case");
  assertEquals(steps.length, 1, "testStepFinished should be emitted for the matched step");
  assertEquals((steps[0].testStepFinished as { testStepResult?: { status?: string } }).testStepResult?.status, "PASSED");
  assertEquals(finished.length, 1, "testCaseFinished should be emitted for the matched case");
  assertEquals(result.success, true);
});

Deno.test("languages: registry exposes 16 adapters", () => {
  assertEquals(
    Object.keys(languages).sort(),
    [
      "c",
      "cpp",
      "csharp",
      "dart",
      "elixir",
      "go",
      "java",
      "javascript",
      "kotlin",
      "perl",
      "php",
      "python",
      "ruby",
      "rust",
      "scala",
      "typescript",
    ],
  );
});

Deno.test("scaffold adapters: discover config and feature directories", async () => {
  const fixtures = [
    ["c", "Makefile"],
    ["cpp", "CMakeLists.txt"],
    ["dart", "pubspec.yaml"],
    ["elixir", "mix.exs"],
    ["perl", "cpanfile"],
    ["java", "pom.xml"],
    ["scala", "build.sbt"],
    ["kotlin", "build.gradle.kts"],
    ["csharp", "specflow.json"],
    ["php", "behat.yml"],
    ["python", "behave.ini"],
    ["rust", "Cargo.toml"],
    ["typescript", "cucumber.json"],
  ] as const;
  for (const [name, configName] of fixtures) {
    const dir = await tempDir();
    if (name === "typescript") {
      await write(
        path.join(dir, configName),
        JSON.stringify({ default: { paths: ["features"] } }),
      );
    } else {
      await write(path.join(dir, configName), "");
    }
    await write(path.join(dir, "features/hello.feature"), "Feature: Hello\n  Scenario: World\n");
    const configFile = await languages[name].findConfig(dir);
    assert(configFile, `${name} should find ${configName}`);
    const config = await languages[name].loadConfiguration(dir, configFile!);
    assertEquals(config.sources.paths, ["features"]);
  }
});

Deno.test("step index: resolves Java/Python definitions with language-service", async () => {
  const dir = await tempDir();
  await write(
    path.join(dir, "src/test/java/StepDefinitions.java"),
    `import io.cucumber.java.en.Given;
public class StepDefinitions {
  @Given("a java step")
  void aJavaStep() {}
}
`,
  );
  await write(
    path.join(dir, "features/steps.py"),
    `@given("a python step")
def a_python_step(context):
    pass
`,
  );
  const javaIndex = await StepIndex.open(dir, "java");
  const javaDefinition = javaIndex.find("a java step");
  assertEquals(javaDefinition?.uri, "src/test/java/StepDefinitions.java");
  assertEquals(javaDefinition?.line, 3);
  assert(javaIndex.find("missing") === undefined);

  const pythonIndex = await StepIndex.open(dir, "python");
  const pythonDefinition = pythonIndex.find("a python step");
  assertEquals(pythonDefinition?.uri, "features/steps.py");
  assertEquals(pythonDefinition?.line, 1);
});

Deno.test("step index: resolves JS/Ruby/Go definitions with language-service", async () => {
  const dir = await tempDir();
  await write(
    path.join(dir, "features/step_definitions/steps.js"),
    "Given('a registered user {string}', () => {})\nWhen('I add {int} and {int}', () => {})\n",
  );
  await write(
    path.join(dir, "features/step_definitions/steps.rb"),
    "Given(/^a ruby step$/) do\nend\n",
  );
  await write(
    path.join(dir, "steps_test.go"),
    "package example\nfunc InitializeScenario(ctx *godog.ScenarioContext) {\n  ctx.Step(`^a go step$`, handler)\n}\n",
  );

  const js = await StepIndex.open(dir, "javascript");
  const jsDefinition = js.find('a registered user "Ada"');
  assertEquals(jsDefinition?.uri, "features/step_definitions/steps.js");
  assertEquals(jsDefinition?.line, 1);
  assert(js.find("missing definition") === undefined);

  const rubyIndex = await StepIndex.open(dir, "ruby");
  const rubyDefinition = rubyIndex.find("a ruby step");
  assertEquals(rubyDefinition?.uri, "features/step_definitions/steps.rb");
  assertEquals(rubyDefinition?.line, 1);

  const goIndex = await StepIndex.open(dir, "go");
  const goDefinition = goIndex.find("a go step");
  assertEquals(goDefinition?.uri, "steps_test.go");
  assertEquals(goDefinition?.line, 3);
});

Deno.test("step index: resolves definitions in a sibling steps dir outside the root", async () => {
  const base = await tempDir();
  const root = path.join(base, "web");
  await write(
    path.join(base, "cucumber/steps/steps.ts"),
    "Given('a registered user {string}', () => {})\nWhen('I add {int} and {int}', () => {})\n",
  );
  await write(path.join(root, "api.ts"), "export {};\n");

  const js = await StepIndex.open(root, "javascript", ["../cucumber/steps/**/*.ts"]);
  const jsDefinition = js.find('a registered user "Ada"');
  assertEquals(jsDefinition?.uri, "../cucumber/steps/steps.ts");
  assertEquals(jsDefinition?.line, 1);
});

Deno.test("messages runtime: preserves child meta, parseError, and testRunFinished message", async () => {
  const emitted: Envelope[] = [];
  const runtime = messagesRuntime("/tmp/project", () => {
    const lines = [
      JSON.stringify({
        meta: {
          protocolVersion: "28.0.0",
          implementation: { name: "cucumber-ruby", version: "9.0.0" },
          runtime: { name: "ruby", version: "3.3.0" },
          os: { name: "linux" },
          cpu: { name: "x64" },
        },
      }),
      JSON.stringify({
        parseError: {
          source: { uri: "features/bad.feature", data: "Feature: bad", mediaType: "text/x.cucumber.gherkin+plain" },
          message: "bad gherkin",
        },
      }),
      JSON.stringify({ testRunStarted: { timestamp: { seconds: 0, nanos: 0 } } }),
      JSON.stringify({
        testRunFinished: {
          success: false,
          timestamp: { seconds: 1, nanos: 0 },
          message: "something went wrong",
        },
      }),
    ];
    return {
      lines: (async function* () {
        for (const line of lines) yield line;
      })(),
      stderr: () => "",
      status: Promise.resolve({ success: true, code: 0, signal: null } as Deno.CommandStatus),
    };
  });

  const external = await runtime.create({
    eventBroadcaster: { emit: (_: "envelope", e: Envelope) => emitted.push(e) } as never,
    newId: (() => {
      let n = 0;
      return () => `id-${++n}`;
    }) as never,
    testRunStartedId: "run-1",
    options: {} as never,
    environment: {} as never,
    sourcedPickles: [] as never,
  });
  const result = await external.run();

  const meta = emitted.find((e) => e.meta);
  assert(meta, "child meta envelope should be forwarded (or replaced with the real implementation)");
  assertEquals((meta!.meta as { implementation?: { name?: string } }).implementation?.name, "cucumber-ruby");

  const parseError = emitted.find((e) => e.parseError);
  assert(parseError, "parseError envelopes should be forwarded");

  assertEquals(result.success, false);
  assertStringIncludes(result.exception?.message ?? "", "something went wrong");
});

Deno.test("go: runtime fails the run when go test exits non-zero", async () => {
  const dir = await tempDir();
  await write(path.join(dir, "go.mod"), "module example\n\nrequire github.com/cucumber/godog v0.12.0\n");
  await write(
    path.join(dir, "features/hello.feature"),
    "Feature: Hello\n  Scenario: World\n    Given a step\n",
  );

  // go test reports a finished run but exits non-zero (e.g. package-level failure).
  const bin = await tempDir();
  const script = path.join(bin, "go");
  const events = [
    { event: "TestRunStarted", version: "0.1.0", timestamp: 1000, suites: 1 },
    { event: "TestCaseStarted", location: "features/hello.feature:2", timestamp: 1001 },
    { event: "TestStepStarted", location: "features/hello.feature:3", timestamp: 1002 },
    { event: "TestStepFinished", location: "features/hello.feature:3", timestamp: 1003, status: "passed" },
    { event: "TestCaseFinished", location: "features/hello.feature:2", timestamp: 1004 },
    { event: "TestRunFinished", status: "passed", timestamp: 1005 },
  ];
  await Deno.writeTextFile(
    script,
    `#!/bin/sh
cat <<'JSON'
${events.map((e) => JSON.stringify(e)).join("\n")}
JSON
exit 1
`,
  );
  await Deno.chmod(script, 0o755);

  const { run } = runGo(dir, bin, [
    { uri: "features/hello.feature", line: 2, id: "pickle-1", stepId: "pickle-step-1", stepLine: 3, stepText: "a step" },
  ]);
  const result = await run();

  assertEquals(result.success, false, "non-zero process exit should fail the run");
});

Deno.test("go: loadConfiguration discovers Paths from subpackage test files", async () => {
  const dir = await tempDir();
  await write(path.join(dir, "go.mod"), "module example\n\nrequire github.com/cucumber/godog v0.12.0\n");
  await write(
    path.join(dir, "sub/godog_test.go"),
    `package sub

import "github.com/cucumber/godog"

var opts = godog.Options{Paths: []string{"sub/features"}}
`,
  );

  const config = await go.loadConfiguration(dir, (await go.findConfig(dir))!);
  assertEquals(config.sources.paths, ["sub/features"]);
});
