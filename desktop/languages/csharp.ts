import type { IExternalRuntimeFactory, IExternalRuntimeParams } from "@cucumber/cucumber/api";
import type {
  Envelope,
  Exception,
  GherkinDocument,
  Pickle,
  TestStepResultStatus,
} from "@cucumber/messages";
import path from "node:path";
import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { astLines } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

interface RuntimeStepOutcome {
  status: TestStepResultStatus;
  message?: string;
  durationMs?: number;
}

interface RuntimeCaseOutcome {
  steps: RuntimeStepOutcome[];
  durationMs?: number;
}

function runtimeTimestamp(ms = Date.now()) {
  return {
    seconds: Math.floor(ms / 1000),
    nanos: (ms % 1000) * 1_000_000,
  };
}

function runtimeDuration(ms: number) {
  return runtimeTimestamp(Math.max(0, ms));
}

function pickleStepLines(
  source: { pickle: Pickle; gherkinDocument: GherkinDocument },
): number[] {
  const lines = astLines(source.gherkinDocument);
  return source.pickle.steps.map((step) => lines.get(step.astNodeIds[0]) ?? 0);
}

function allPassedOutcomes(count: number): RuntimeStepOutcome[] {
  return Array.from({ length: count }, () => ({
    status: "PASSED" as TestStepResultStatus,
  }));
}

function allSkippedOutcomes(count: number): RuntimeStepOutcome[] {
  return Array.from({ length: count }, () => ({
    status: "SKIPPED" as TestStepResultStatus,
  }));
}

function failureStepOutcomes(
  source: { pickle: Pickle; gherkinDocument: GherkinDocument },
  failingLine: number | undefined,
  status: TestStepResultStatus,
  message?: string,
): RuntimeStepOutcome[] {
  const lines = pickleStepLines(source);
  let failingIndex = failingLine === undefined ? -1 : lines.indexOf(failingLine);
  if (failingIndex < 0) failingIndex = 0;
  return source.pickle.steps.map((_, index) => {
    if (index < failingIndex) return { status: "PASSED" as TestStepResultStatus };
    if (index === failingIndex) return { status, message };
    return { status: "SKIPPED" as TestStepResultStatus };
  });
}

function normalizeScenarioName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function runtimeStatusFails(status: TestStepResultStatus, strict: boolean): boolean {
  if (status === "FAILED" || status === "AMBIGUOUS" || status === "UNKNOWN") return true;
  if (strict && (status === "PENDING" || status === "UNDEFINED")) return true;
  return false;
}

function emitRuntimeOutcomes(
  params: IExternalRuntimeParams,
  outcomeFor: (
    source: IExternalRuntimeParams["sourcedPickles"][number],
  ) => RuntimeCaseOutcome | undefined,
): { success: boolean; exception?: Exception } {
  const { eventBroadcaster, newId, sourcedPickles, testRunStartedId, options } = params;
  const emit = (envelope: Envelope) => eventBroadcaster.emit("envelope", envelope);
  const strict = options.strict !== false;
  let failed = false;

  const cases = sourcedPickles.map((source) => {
    const testCaseId = newId();
    const stepIds = source.pickle.steps.map(() => newId());
    emit({
      testCase: {
        id: testCaseId,
        pickleId: source.pickle.id,
        testRunStartedId,
        testSteps: source.pickle.steps.map((step, index) => ({
          id: stepIds[index],
          pickleStepId: step.id,
          stepDefinitionIds: [],
        })),
      },
    });
    return { source, testCaseId, stepIds, outcome: outcomeFor(source) };
  });

  for (const testCase of cases) {
    const startedMs = Date.now();
    const testCaseStartedId = newId();
    emit({
      testCaseStarted: {
        id: testCaseStartedId,
        testCaseId: testCase.testCaseId,
        attempt: 0,
        timestamp: runtimeTimestamp(startedMs),
      },
    });

    const expectedSteps = testCase.source.pickle.steps.length;
    const provided = testCase.outcome?.steps ?? [];
    let elapsed = 0;
    for (let index = 0; index < expectedSteps; index++) {
      const outcome = provided[index] ?? {
        status: "SKIPPED" as TestStepResultStatus,
      };
      const stepMs = Math.max(0, outcome.durationMs ?? 0);
      const startedAt = startedMs + elapsed;
      elapsed += stepMs;
      emit({
        testStepStarted: {
          testCaseStartedId,
          testStepId: testCase.stepIds[index],
          timestamp: runtimeTimestamp(startedAt),
        },
      });
      if (runtimeStatusFails(outcome.status, strict)) failed = true;
      emit({
        testStepFinished: {
          testCaseStartedId,
          testStepId: testCase.stepIds[index],
          testStepResult: {
            status: outcome.status,
            duration: runtimeDuration(stepMs),
            message: outcome.message,
            exception: outcome.message
              ? { type: "Error", message: outcome.message }
              : undefined,
          },
          timestamp: runtimeTimestamp(startedAt + stepMs),
        },
      });
    }

    const totalMs = testCase.outcome?.durationMs ?? elapsed;
    emit({
      testCaseFinished: {
        testCaseStartedId,
        willBeRetried: false,
        timestamp: runtimeTimestamp(startedMs + Math.max(totalMs, elapsed)),
      },
    });
  }

  return { success: !failed };
}

const CONFIG_FILES = ["reqnroll.json", "specflow.json"];
const FEATURE_DIRS = ["features", "Features", "tests", "Tests"];

async function findCsharpConfig(root: string): Promise<string | null> {
  const exact = await firstExisting(root, CONFIG_FILES);
  if (exact) return exact;
  try {
    for await (const entry of Deno.readDir(root)) {
      if (entry.isFile && (entry.name.endsWith(".csproj") || entry.name.endsWith(".sln"))) {
        return path.join(root, entry.name);
      }
    }
  } catch {
    // no readable root
  }
  return null;
}

interface TrxCase {
  testName: string;
  outcome: string;
  errorMessage?: string;
  stdout: string;
  durationMs: number;
  used: boolean;
}

function decodeCsharpXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function csharpXmlAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  for (const match of source.matchAll(pattern)) {
    attributes[match[1]] = decodeCsharpXmlEntities(match[2]);
  }
  return attributes;
}

function csharpXmlElements(
  xml: string,
  tag: string,
): Array<{ attributes: Record<string, string>; inner: string }> {
  const elements: Array<{ attributes: Record<string, string>; inner: string }> = [];
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, "g");
  for (const match of xml.matchAll(pattern)) {
    elements.push({
      attributes: csharpXmlAttributes(match[1]),
      inner: match[2],
    });
  }
  return elements;
}

function csharpXmlText(inner: string): string {
  return decodeCsharpXmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
}

function parseTrxDuration(value: string | undefined): number {
  if (!value) return 0;
  const match = value.match(/^(?:(\d+)\.)?(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!match) return 0;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  return Math.round((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000);
}

function parseTrx(xml: string): TrxCase[] {
  const results: TrxCase[] = [];
  for (const element of csharpXmlElements(xml, "UnitTestResult")) {
    const attrs = element.attributes;
    const stdoutElement = csharpXmlElements(element.inner, "StdOut")[0];
    const errorInfo = csharpXmlElements(element.inner, "ErrorInfo")[0];
    const messageElement = errorInfo
      ? csharpXmlElements(errorInfo.inner, "Message")[0]
      : undefined;
    results.push({
      testName: attrs.testName ?? "",
      outcome: attrs.outcome ?? "",
      errorMessage: messageElement ? csharpXmlText(messageElement.inner) : undefined,
      stdout: stdoutElement ? csharpXmlText(stdoutElement.inner) : "",
      durationMs: parseTrxDuration(attrs.duration),
      used: false,
    });
  }
  return results;
}

function csharpOutcome(test: TrxCase): TestStepResultStatus {
  const outcome = test.outcome.toLowerCase();
  if (outcome === "passed") return "PASSED" as TestStepResultStatus;
  if (outcome === "failed") return "FAILED" as TestStepResultStatus;
  if (outcome === "notexecuted" || outcome === "inconclusive" || outcome === "skipped") {
    const details = `${test.errorMessage ?? ""}\n${test.stdout}`;
    if (/pending|not implemented/i.test(details)) return "PENDING" as TestStepResultStatus;
    return "SKIPPED" as TestStepResultStatus;
  }
  return "FAILED" as TestStepResultStatus;
}

function parseCsharpStdoutSteps(
  source: IExternalRuntimeParams["sourcedPickles"][number],
  test: TrxCase,
  scenarioStatus: TestStepResultStatus,
): RuntimeStepOutcome[] {
  const count = source.pickle.steps.length;
  if (scenarioStatus === "PASSED") return allPassedOutcomes(count);
  const steps: RuntimeStepOutcome[] = [];
  for (const rawLine of test.stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(Given|When|Then|And|But|\*)\s/.test(line)) {
      steps.push({ status: "SKIPPED" as TestStepResultStatus });
      continue;
    }
    if (!line.startsWith("->") || steps.length === 0) continue;
    const detail = line.slice(2).trim();
    const current = steps[steps.length - 1];
    if (detail.startsWith("pending")) {
      current.status = "PENDING" as TestStepResultStatus;
      current.message = detail.replace(/^pending:\s*/, "") || undefined;
    } else if (detail.startsWith("failed") || detail.startsWith("error")) {
      current.status = "FAILED" as TestStepResultStatus;
      current.message = detail.replace(/^(?:failed|error):\s*/, "") || undefined;
    } else if (detail.startsWith("passed")) {
      current.status = "PASSED" as TestStepResultStatus;
    } else if (detail.startsWith("skipped")) {
      current.status = "SKIPPED" as TestStepResultStatus;
    }
  }
  if (steps.length === 0) {
    return failureStepOutcomes(
      source,
      undefined,
      scenarioStatus,
      test.errorMessage ?? test.stdout.split(/\r?\n/).find((line) => line.trim())?.trim(),
    );
  }
  return Array.from({ length: count }, (_, index) =>
    steps[index] ?? { status: "SKIPPED" as TestStepResultStatus }
  );
}

function csharpRuntime(root: string, signal: AbortSignal): IExternalRuntimeFactory {
  return {
    async create(params) {
      return {
        async run() {
          const resultsDir = await Deno.makeTempDir({ prefix: "pepperoni-csharp-" });
          try {
            const child = spawn(
              "dotnet",
              [
                "test",
                "--nologo",
                "--logger",
                "trx;LogFileName=results.trx",
                "--results-directory",
                resultsDir,
              ],
              root,
              signal,
            );
            const stdoutTail: string[] = [];
            for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
              stdoutTail.push(line);
              if (stdoutTail.length > 80) stdoutTail.shift();
            }
            const status = await child.status;
            const outputTail = [...stdoutTail, child.stderr()].filter(Boolean).join("\n");

            const trxPath = path.join(resultsDir, "results.trx");
            let xml: string | undefined;
            try {
              xml = await Deno.readTextFile(trxPath);
            } catch {
              try {
                for await (const entry of Deno.readDir(resultsDir)) {
                  if (entry.isFile && entry.name.endsWith(".trx")) {
                    xml = await Deno.readTextFile(path.join(resultsDir, entry.name));
                    break;
                  }
                }
              } catch {
                // no results
              }
            }
            if (!xml) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `dotnet test exited with code ${status.code}\n${
                    outputTail.split(/\r?\n/).slice(-30).join("\n")
                  }`,
                },
              };
            }

            const trxCases = parseTrx(xml);
            const outcomes = new Map<
              IExternalRuntimeParams["sourcedPickles"][number],
              RuntimeCaseOutcome
            >();
            for (const source of params.sourcedPickles) {
              const wanted = normalizeScenarioName(source.pickle.name);
              const test = trxCases.find((candidate) =>
                !candidate.used &&
                (candidate.testName === source.pickle.name ||
                  normalizeScenarioName(candidate.testName) === wanted)
              );
              if (!test) continue;
              test.used = true;
              const scenarioStatus = csharpOutcome(test);
              outcomes.set(source, {
                steps: parseCsharpStdoutSteps(source, test, scenarioStatus),
                durationMs: test.durationMs,
              });
            }

            if (outcomes.size === 0) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `dotnet test exited with code ${status.code} without matching test results\n${
                    outputTail.split(/\r?\n/).slice(-30).join("\n")
                  }`,
                },
              };
            }
            return emitRuntimeOutcomes(params, (source) => outcomes.get(source));
          } finally {
            try {
              await Deno.remove(resultsDir, { recursive: true });
            } catch {
              // best effort cleanup
            }
          }
        },
      };
    },
  };
}

/** C# / Reqnroll (SpecFlow) projects. */
export const csharp: Language = {
  findConfig: findCsharpConfig,

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: (root, signal) => csharpRuntime(root, signal),
};
