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


const CONFIG_FILES = ["behat.yml", "behat.yaml", "behat.yml.dist", "behat.yaml.dist"];
const FEATURE_DIRS = ["features"];

interface BehatFailure {
  message?: string;
  type?: string;
}

interface BehatScenario {
  name?: string;
  status?: string;
  line?: number;
  time?: number;
  failures?: BehatFailure[];
}

interface BehatFeature {
  name?: string;
  file?: string;
  scenarios?: BehatScenario[];
}

interface BehatSuite {
  features?: BehatFeature[];
}

interface BehatReport {
  suites?: BehatSuite[];
}

interface PhpScenarioResult {
  name: string;
  file: string;
  scenario: BehatScenario;
  used: boolean;
}

async function phpIsFile(file: string): Promise<boolean> {
  try {
    return (await Deno.stat(file)).isFile;
  } catch {
    return false;
  }
}

async function phpBehatCommand(root: string): Promise<string> {
  const local = path.join(root, "vendor", "bin", "behat");
  return await phpIsFile(local) ? local : "behat";
}

function phpNormalizePath(root: string, file: string | undefined): string {
  if (!file) return "";
  return path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
}

function phpScenarioStatus(status: string | undefined): TestStepResultStatus {
  switch ((status ?? "").toLowerCase()) {
    case "passed":
      return "PASSED" as TestStepResultStatus;
    case "pending":
      return "PENDING" as TestStepResultStatus;
    case "undefined":
      return "UNDEFINED" as TestStepResultStatus;
    case "skipped":
      return "SKIPPED" as TestStepResultStatus;
    case "ambiguous":
      return "AMBIGUOUS" as TestStepResultStatus;
    default:
      return "FAILED" as TestStepResultStatus;
  }
}

function flattenBehatScenarios(report: BehatReport): PhpScenarioResult[] {
  const result: PhpScenarioResult[] = [];
  for (const suite of report.suites ?? []) {
    for (const feature of suite.features ?? []) {
      for (const scenario of feature.scenarios ?? []) {
        result.push({
          name: scenario.name ?? "",
          file: feature.file ?? "",
          scenario,
          used: false,
        });
      }
    }
  }
  return result;
}

function takePhpScenario(
  root: string,
  scenarios: PhpScenarioResult[],
  source: IExternalRuntimeParams["sourcedPickles"][number],
): PhpScenarioResult | undefined {
  const wantedName = source.pickle.name;
  const wantedUri = source.pickle.uri;
  const normalizedName = normalizeScenarioName(wantedName);
  const candidates = scenarios.filter((candidate) => !candidate.used);
  let found = candidates.find((candidate) =>
    candidate.name === wantedName &&
    (!candidate.file || phpNormalizePath(root, candidate.file) === wantedUri)
  );
  found ??= candidates.find((candidate) =>
    normalizeScenarioName(candidate.name) === normalizedName &&
    (!candidate.file || phpNormalizePath(root, candidate.file) === wantedUri)
  );
  found ??= candidates.find((candidate) =>
    normalizeScenarioName(candidate.name) === normalizedName
  );
  if (found) found.used = true;
  return found;
}

function phpStepOutcomes(
  source: IExternalRuntimeParams["sourcedPickles"][number],
  scenario: BehatScenario,
  status: TestStepResultStatus,
  message?: string,
): RuntimeStepOutcome[] {
  const count = source.pickle.steps.length;
  if (status === "PASSED") return allPassedOutcomes(count);
  if (status === "SKIPPED") return allSkippedOutcomes(count);
  let failingIndex = -1;
  if (message) {
    const prefix = message.match(/^\s*(?:Given|When|Then|And|But|\*)\s+(.*?):\s*/);
    if (prefix) {
      failingIndex = source.pickle.steps.findIndex((step) => step.text === prefix[1]);
    }
    if (failingIndex < 0) {
      const sortedSteps = source.pickle.steps
        .map((step, index) => ({ text: step.text, index }))
        .sort((a, b) => b.text.length - a.text.length);
      const matched = sortedSteps.find((step) => step.text && message.includes(step.text));
      if (matched) failingIndex = matched.index;
    }
  }
  const line = failingIndex >= 0 ? pickleStepLines(source)[failingIndex] : undefined;
  return failureStepOutcomes(source, line, status, message);
}

function beautifyPhpMessage(scenario: BehatScenario): string | undefined {
  const failure = scenario.failures?.[0];
  if (!failure) return undefined;
  return failure.message ?? failure.type;
}

function phpRuntime(root: string, signal: AbortSignal): IExternalRuntimeFactory {
  return {
    async create(params) {
      return {
        async run() {
          const tempDir = await Deno.makeTempDir({ prefix: "pepperoni-php-" });
          const jsonPath = path.join(tempDir, "behat.json");
          try {
            const command = await phpBehatCommand(root);
            const child = spawn(
              command,
              ["--format", "json", "--out", jsonPath],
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

            let report: BehatReport;
            try {
              report = JSON.parse(await Deno.readTextFile(jsonPath)) as BehatReport;
            } catch (error) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `${command} exited with code ${status.code}: ${
                    error instanceof Error ? error.message : String(error)
                  }\n${outputTail.split(/\r?\n/).slice(-30).join("\n")}`,
                },
              };
            }

            const scenarios = flattenBehatScenarios(report);
            const outcomes = new Map<
              IExternalRuntimeParams["sourcedPickles"][number],
              RuntimeCaseOutcome
            >();
            for (const source of params.sourcedPickles) {
              const found = takePhpScenario(root, scenarios, source);
              if (!found) continue;
              const scenarioStatus = phpScenarioStatus(found.scenario.status);
              const message = beautifyPhpMessage(found.scenario);
              outcomes.set(source, {
                steps: phpStepOutcomes(source, found.scenario, scenarioStatus, message),
                durationMs: Math.max(0, Math.round((found.scenario.time ?? 0) * 1000)),
              });
            }

            if (outcomes.size === 0) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `${command} exited with code ${status.code} without matching scenarios\n${
                    outputTail.split(/\r?\n/).slice(-30).join("\n")
                  }`,
                },
              };
            }
            return emitRuntimeOutcomes(params, (source) => outcomes.get(source));
          } finally {
            try {
              await Deno.remove(tempDir, { recursive: true });
            } catch {
              // best effort cleanup
            }
          }
        },
      };
    },
  };
}

/** PHP / Behat projects. */
export const php: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: (root, signal) => phpRuntime(root, signal),
};
