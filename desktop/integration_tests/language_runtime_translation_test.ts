import { assert, assertEquals } from "jsr:@std/assert";
import type { Envelope, Pickle } from "@cucumber/messages";
import path from "node:path";
import { languages } from "../languages/index.ts";
import { astLines } from "../languages/support/pickles.ts";
import { Runner } from "../runner.ts";

const demos = path.resolve(import.meta.dirname!, "..", "demo");

async function writeExecutable(file: string, body: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), { recursive: true });
  await Deno.writeTextFile(file, `#!/bin/sh\n${body}\n`);
  await Deno.chmod(file, 0o755);
}

async function copyDemo(language: string, destination: string): Promise<void> {
  const result = await new Deno.Command("cp", {
    args: ["-a", path.join(demos, language), destination],
    stdout: "null",
    stderr: "piped",
  }).output();
  if (!result.success) {
    throw new Error(`cp failed: ${new TextDecoder().decode(result.stderr)}`);
  }
  await new Deno.Command("chmod", {
    args: ["-R", "u+w", destination],
    stdout: "null",
    stderr: "null",
  }).output();
}

function sortedStatuses(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

function countStatuses(envelopes: Envelope[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const envelope of envelopes) {
    const status = envelope.testStepFinished?.testStepResult.status;
    if (!status) continue;
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return sortedStatuses(counts);
}

function collectedMessages(envelopes: Envelope[]): string {
  const parts: string[] = [];
  for (const envelope of envelopes) {
    const result = envelope.testStepFinished?.testStepResult;
    if (result?.message) parts.push(result.message);
    if (result?.exception?.message) parts.push(result.exception.message);
  }
  return parts.join("\n");
}

async function withFixture(
  languageName: string,
  prepare: (root: string, binDir: string) => Promise<void>,
  expected: {
    success: boolean;
    cases: number;
    statuses: Record<string, number>;
    includes?: string[];
  },
): Promise<void> {
  const tempRoot = await Deno.makeTempDir({ prefix: `pepperoni-runtime-${languageName}-` });
  const root = path.join(tempRoot, "project");
  const binDir = path.join(tempRoot, "bin");
  await copyDemo(languageName, root);
  await Deno.mkdir(binDir, { recursive: true });
  const oldPath = Deno.env.get("PATH") ?? "";
  try {
    await prepare(root, binDir);
    Deno.env.set("PATH", `${binDir}:${oldPath}`);
    const runner = await Runner.open(languages[languageName], root);
    const envelopes: Envelope[] = [];
    const result = await runner.start({}, (envelope) => envelopes.push(envelope));
    assertEquals(result.success, expected.success, `${languageName}: run success`);
    assertEquals(
      envelopes.filter((envelope) => envelope.testCaseFinished).length,
      expected.cases,
      `${languageName}: completed test cases`,
    );
    assertEquals(countStatuses(envelopes), expected.statuses, `${languageName}: step statuses`);
    const messages = collectedMessages(envelopes);
    for (const text of expected.includes ?? []) {
      assert(messages.includes(text), `${languageName}: messages should include ${JSON.stringify(text)}`);
    }
  } finally {
    Deno.env.set("PATH", oldPath);
    try {
      await Deno.remove(tempRoot, { recursive: true });
    } catch {
      // best effort cleanup
    }
  }
}

interface ListedPickle {
  pickle: Pickle;
  lines: number[];
}

async function listPickles(root: string, languageName: string): Promise<ListedPickle[]> {
  const runner = await Runner.open(languages[languageName], root);
  const envelopes = await runner.list();
  const docs = new Map(
    envelopes.flatMap((envelope) => envelope.gherkinDocument
      ? [[envelope.gherkinDocument.uri ?? "", envelope.gherkinDocument] as const]
      : []),
  );
  return envelopes.flatMap((envelope) => {
    if (!envelope.pickle) return [];
    const pickle = envelope.pickle;
    const doc = docs.get(pickle.uri);
    const lineMap = doc ? astLines(doc) : new Map<string, number>();
    const lines = pickle.steps.map((step) => lineMap.get(step.astNodeIds[0]) ?? 0);
    return [{ pickle, lines }];
  });
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function writeMessagesFixture(
  root: string,
  languageName: string,
  fixtureFile: string,
): Promise<void> {
  const runner = await Runner.open(languages[languageName], root);
  const listed = await runner.list();
  const lines: unknown[] = [{
    testRunStarted: { timestamp: { seconds: 0, nanos: 0 } },
  }];
  for (const envelope of listed) {
    if (envelope.gherkinDocument) lines.push(envelope);
  }
  const pickles = listed.flatMap((envelope) => envelope.pickle ? [envelope.pickle] : []);
  for (const pickle of pickles) {
    lines.push({ pickle });
  }

  let caseIndex = 0;
  const timestamp = { seconds: 1, nanos: 0 };
  for (const pickle of pickles) {
    const testCaseId = `fixture-case-${caseIndex}`;
    const startedId = `fixture-started-${caseIndex}`;
    const stepIds = pickle.steps.map((_, index) => `fixture-step-${caseIndex}-${index}`);
    lines.push({
      testCase: {
        id: testCaseId,
        pickleId: pickle.id,
        testRunStartedId: "fixture-run",
        testSteps: pickle.steps.map((step, index) => ({
          id: stepIds[index],
          pickleStepId: step.id,
          stepDefinitionIds: [],
        })),
      },
    });
    lines.push({
      testCaseStarted: {
        id: startedId,
        testCaseId,
        attempt: 0,
        timestamp,
      },
    });
    pickle.steps.forEach((_, stepIndex) => {
      let status = "PASSED";
      let message: string | undefined;
      if (languageName === "javascript") {
        if (pickle.name.includes("Free shipping") && stepIndex === pickle.steps.length - 1) {
          status = "FAILED";
          message = "cart total of 12 is below the 20 free-shipping minimum";
        }
      } else if (stepIndex === 0) {
        status = "PENDING";
        message = "TODO: implement me";
      } else {
        status = "SKIPPED";
      }
      lines.push({
        testStepStarted: {
          testCaseStartedId: startedId,
          testStepId: stepIds[stepIndex],
          timestamp,
        },
      });
      lines.push({
        testStepFinished: {
          testCaseStartedId: startedId,
          testStepId: stepIds[stepIndex],
          testStepResult: {
            status,
            duration: { seconds: 0, nanos: 100_000_000 },
            message,
            exception: message ? { type: "Error", message } : undefined,
          },
          timestamp,
        },
      });
    });
    lines.push({
      testCaseFinished: {
        testCaseStartedId: startedId,
        willBeRetried: false,
        timestamp,
      },
    });
    caseIndex++;
  }
  lines.push({
    testRunFinished: {
      success: false,
      timestamp,
    },
  });
  await Deno.writeTextFile(path.join(root, fixtureFile), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
}

async function prepareLocalCucumber(root: string, languageName: string): Promise<void> {
  await writeMessagesFixture(root, languageName, "fixture.ndjson");
  await writeExecutable(
    path.join(root, "node_modules", ".bin", "cucumber-js"),
    "cat fixture.ndjson\nexit 0",
  );
}

Deno.test("javascript runtime: translates 2 passing scenarios and 1 failing assertion into Messages", async () => {
  await withFixture(
    "javascript",
    (root) => prepareLocalCucumber(root, "javascript"),
    {
      success: false,
      cases: 3,
      statuses: { FAILED: 1, PASSED: 6 },
      includes: ["cart total of 12 is below the 20 free-shipping minimum"],
    },
  );
});

Deno.test("typescript runtime: translates pending steps into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "typescript",
    (root) => prepareLocalCucumber(root, "typescript"),
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: implement me"],
    },
  );
});

Deno.test("ruby runtime: translates pending steps into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "ruby",
    async (root, binDir) => {
      await writeMessagesFixture(root, "ruby", "fixture.ndjson");
      await writeExecutable(path.join(binDir, "bundle"), "cat fixture.ndjson\nexit 0");
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: implement me"],
    },
  );
});

Deno.test("go runtime: translates godog pending events into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "go",
    async (root, binDir) => {
      const pickles = await listPickles(root, "go");
      const lines: unknown[] = [
        { event: "TestRunStarted", version: "0.1.0", timestamp: 1000, suites: 1 },
      ];
      let time = 1001;
      for (const { pickle, lines: stepLines } of pickles) {
        const scenarioLine = pickle.location?.line ?? 0;
        lines.push({
          event: "TestCaseStarted",
          location: `${pickle.uri}:${scenarioLine}`,
          timestamp: time++,
        });
        pickle.steps.forEach((_, index) => {
          const location = `${pickle.uri}:${stepLines[index]}`;
          lines.push({ event: "TestStepStarted", location, timestamp: time++ });
          lines.push({
            event: "TestStepFinished",
            location,
            timestamp: time++,
            status: index === 0 ? "pending" : "skipped",
          });
        });
        lines.push({
          event: "TestCaseFinished",
          location: `${pickle.uri}:${scenarioLine}`,
          timestamp: time++,
        });
      }
      lines.push({ event: "TestRunFinished", status: "passed", timestamp: time });
      await Deno.writeTextFile(
        path.join(root, "go-events.ndjson"),
        lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
      );
      await writeExecutable(path.join(binDir, "go"), "cat go-events.ndjson\nexit 0");
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
    },
  );
});

Deno.test("java runtime: translates Cucumber-JVM PendingException errors into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "java",
    async (root, binDir) => {
      const pickles = await listPickles(root, "java");
      const xml = `<?xml version="1.0"?><testsuite>${
        pickles.map(({ pickle, lines }) =>
          `<testcase name="${escapeXml(pickle.name)}" classname="File manager" time="0.001"><error message="TODO: implement me" type="io.cucumber.java.PendingException">${pickle.uri}:${lines[0]}</error></testcase>`
        ).join("")
      }</testsuite>`;
      await Deno.writeTextFile(path.join(root, "surefire.xml"), xml);
      await writeExecutable(
        path.join(binDir, "mvn"),
        "mkdir -p target/surefire-reports\ncat surefire.xml > target/surefire-reports/TEST-demo.xml\nexit 1",
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: implement me"],
    },
  );
});

Deno.test("scala runtime: translates Cucumber-JVM PendingException errors into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "scala",
    async (root, binDir) => {
      const pickles = await listPickles(root, "scala");
      const xml = `<?xml version="1.0"?><testsuite>${
        pickles.map(({ pickle, lines }) =>
          `<testcase name="${escapeXml(pickle.name)}" classname="File manager" time="0.001"><error message="TODO: implement me" type="io.cucumber.java.PendingException">${pickle.uri}:${lines[0]}</error></testcase>`
        ).join("")
      }</testsuite>`;
      await Deno.writeTextFile(path.join(root, "surefire.xml"), xml);
      await writeExecutable(
        path.join(binDir, "mvn"),
        "mkdir -p target/surefire-reports\ncat surefire.xml > target/surefire-reports/TEST-demo.xml\nexit 1",
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: implement me"],
    },
  );
});

Deno.test("kotlin runtime: translates Cucumber-JVM PendingException errors into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "kotlin",
    async (root, binDir) => {
      const pickles = await listPickles(root, "kotlin");
      const xml = `<?xml version="1.0"?><testsuite>${
        pickles.map(({ pickle, lines }) =>
          `<testcase name="${escapeXml(pickle.name)}" classname="File manager" time="0.001"><error message="TODO: implement me" type="io.cucumber.java.PendingException">${pickle.uri}:${lines[0]}</error></testcase>`
        ).join("")
      }</testsuite>`;
      await Deno.writeTextFile(path.join(root, "surefire.xml"), xml);
      await writeExecutable(
        path.join(binDir, "mvn"),
        "mkdir -p target/surefire-reports\ncat surefire.xml > target/surefire-reports/TEST-demo.xml\nexit 1",
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: implement me"],
    },
  );
});

Deno.test("csharp runtime: translates Reqnroll NotExecuted pending results into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "csharp",
    async (root, binDir) => {
      const pickles = await listPickles(root, "csharp");
      const resultsXml = pickles.map(({ pickle }) => {
        const testName = pickle.name
          .split(/[^A-Za-z0-9]+/)
          .filter(Boolean)
          .map((word) => word[0].toUpperCase() + word.slice(1))
          .join("");
        return `<UnitTestResult testName="${testName}" outcome="NotExecuted" duration="00:00:00.001"><Output><StdOut>When I ...\n-&gt; pending: Steps.WhenI(): The step definition is not implemented.\nThen ...\n-&gt; skipped because of previous errors</StdOut><ErrorInfo><Message>One or more step definitions are not implemented yet.</Message></ErrorInfo></Output></UnitTestResult>`;
      }).join("");
      await Deno.writeTextFile(
        path.join(root, "results.trx"),
        `<?xml version="1.0"?><TestRun><Results>${resultsXml}</Results></TestRun>`,
      );
      await writeExecutable(
        path.join(binDir, "dotnet"),
        `dir=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--results-directory" ]; then shift; dir="$1"; fi
  shift
done
mkdir -p "$dir"
cat results.trx > "$dir/results.trx"
exit 0`,
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["not implemented"],
    },
  );
});

Deno.test("php runtime: translates Behat pending scenarios into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "php",
    async (root) => {
      const pickles = await listPickles(root, "php");
      const report = {
        suites: [{
          features: [{
            name: "File manager",
            file: "features/file-manager.feature",
            scenarios: pickles.map(({ pickle }) => ({
              name: pickle.name,
              line: pickle.location?.line ?? 0,
              status: "pending",
              time: 0.001,
              failures: [{
                message: `When ${pickle.steps[0].text}: TODO: write pending definition`,
                type: "pending",
              }],
            })),
          }],
        }],
      };
      await Deno.writeTextFile(
        path.join(root, "behat-fixture.json"),
        JSON.stringify(report),
      );
      await writeExecutable(
        path.join(root, "vendor", "bin", "behat"),
        `out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--out" ]; then shift; out="$1"; fi
  shift
done
cat behat-fixture.json > "$out"
exit 0`,
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
      includes: ["TODO: write pending definition"],
    },
  );
});

Deno.test("python runtime: translates Behave pending steps into PENDING and SKIPPED Messages", async () => {
  await withFixture(
    "python",
    async (root, binDir) => {
      const pickles = await listPickles(root, "python");
      const report = [{
        name: "File manager",
        location: "features/file-manager.feature:1",
        elements: pickles.map(({ pickle, lines }) => ({
          type: "scenario",
          name: pickle.name,
          location: `${pickle.uri}:${pickle.location?.line ?? 0}`,
          steps: pickle.steps.map((step, index) => ({
            keyword: index === 0 ? "When" : "Then",
            name: step.text,
            location: `${pickle.uri}:${lines[index]}`,
            ...(index === 0 ? { result: { status: "pending", duration: 0.001 } } : {}),
          })),
        })),
      }];
      await Deno.writeTextFile(
        path.join(root, "behave-fixture.json"),
        JSON.stringify(report),
      );
      await writeExecutable(
        path.join(binDir, "behave"),
        `out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--out" ]; then shift; out="$1"; fi
  shift
done
cat behave-fixture.json > "$out"
exit 1`,
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { PENDING: 5, SKIPPED: 5 },
    },
  );
});

Deno.test("rust runtime: translates cucumber-rs step panics into FAILED and SKIPPED Messages", async () => {
  await withFixture(
    "rust",
    async (root, binDir) => {
      const pickles = await listPickles(root, "rust");
      const output = [
        "Feature: File manager",
      ];
      for (const { pickle, lines } of pickles) {
        output.push(
          `  Scenario: ${pickle.name}`,
          "   ✘  When I ...",
          "      Step failed:",
          `      Defined: ${pickle.uri}:${lines[0]}:5`,
          "      Matched: src/main.rs:6:1",
          "      Step panicked. Captured output: not implemented: pending step",
        );
      }
      await Deno.writeTextFile(
        path.join(root, "rust-output.txt"),
        output.join("\n") + "\n",
      );
      await writeExecutable(
        path.join(binDir, "cargo"),
        "cat rust-output.txt\nexit 101",
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { FAILED: 5, SKIPPED: 5 },
      includes: ["not implemented: pending step"],
    },
  );
});

Deno.test("c runtime: translates passing C test output into PASSED Messages", async () => {
  await withFixture(
    "c",
    async (_root, binDir) => {
      await writeExecutable(
        path.join(binDir, "make"),
        "echo '5 scenarios, 10 steps passed'\nexit 0",
      );
    },
    {
      success: true,
      cases: 5,
      statuses: { PASSED: 10 },
    },
  );
});

Deno.test("cpp runtime: translates passing C++ test output into PASSED Messages", async () => {
  await withFixture(
    "cpp",
    async (root, binDir) => {
      await writeExecutable(path.join(binDir, "cmake"), "exit 0");
      await writeExecutable(
        path.join(root, "build", "runner"),
        "echo '5 scenarios, 10 steps passed'\nexit 0",
      );
    },
    {
      success: true,
      cases: 5,
      statuses: { PASSED: 10 },
    },
  );
});

Deno.test("dart runtime: translates UnimplementedError step failures into FAILED and SKIPPED Messages", async () => {
  await withFixture(
    "dart",
    async (root, binDir) => {
      const pickles = await listPickles(root, "dart");
      const output = [];
      for (const { pickle, lines } of pickles) {
        output.push(
          `FAILED: Scenario ${pickle.name} # ${pickle.uri}:${pickle.location?.line ?? 0}`,
          `   × When ${pickle.steps[0]?.text ?? ""} # ${pickle.uri}:${lines[0]} took 1ms`,
          "      Exception: UnimplementedError",
        );
      }
      output.push(
        "5 scenarios (5 failed)",
        "10 steps (5 skipped, 5 failed)",
        "Instance of 'GherkinTestRunFailedException'",
      );
      await Deno.writeTextFile(
        path.join(root, "dart-output.txt"),
        output.join("\n") + "\n",
      );
      await writeExecutable(
        path.join(binDir, "dart"),
        `if [ "$1" = "pub" ]; then exit 0; fi
cat dart-output.txt
exit 255`,
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { FAILED: 5, SKIPPED: 5 },
      includes: ["UnimplementedError"],
    },
  );
});

Deno.test("elixir runtime: translates WhiteBread step failures into FAILED and SKIPPED Messages", async () => {
  await withFixture(
    "elixir",
    async (root, binDir) => {
      const pickles = await listPickles(root, "elixir");
      const output = [];
      for (const { pickle } of pickles) {
        output.push(`${pickle.name} ---> failed`);
      }
      output.push("5 scenario failed for File manager");
      for (const { pickle } of pickles) {
        output.push(
          `  - ${pickle.name} --> execution failure: I ...:`,
          "Exception: not implemented:",
        );
      }
      await Deno.writeTextFile(
        path.join(root, "elixir-output.txt"),
        output.join("\n") + "\n",
      );
      await writeExecutable(
        path.join(binDir, "mix"),
        `if [ "$1" = "deps.get" ]; then exit 0; fi
cat elixir-output.txt
exit 1`,
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { FAILED: 5, SKIPPED: 5 },
      includes: ["not implemented"],
    },
  );
});

Deno.test("perl runtime: translates pherkin step failures into FAILED and SKIPPED Messages", async () => {
  await withFixture(
    "perl",
    async (root, binDir) => {
      const pickles = await listPickles(root, "perl");
      const output = ["Feature: File manager"];
      for (const { pickle, lines } of pickles) {
        output.push(
          `Scenario: ${pickle.name}`,
          "  When I ...",
          `      step defined at ${pickle.uri} line ${lines[0]}.`,
          "          not ok - Step ran to completion",
          "          # Exception:",
          "          # not implemented",
        );
      }
      await Deno.writeTextFile(
        path.join(root, "perl-output.txt"),
        output.join("\n") + "\n",
      );
      await writeExecutable(
        path.join(binDir, "pherkin"),
        "cat perl-output.txt\nexit 2",
      );
    },
    {
      success: false,
      cases: 5,
      statuses: { FAILED: 5, SKIPPED: 5 },
      includes: ["not implemented"],
    },
  );
});
