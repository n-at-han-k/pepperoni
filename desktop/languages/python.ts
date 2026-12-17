import type { IExternalRuntimeFactory, IExternalRuntimeParams } from "@cucumber/cucumber/api";
import type {
  Envelope,
  Exception,
  GherkinDocument,
  Pickle,
  TestStepResultStatus,
} from "@cucumber/messages";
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


const CONFIG_FILES = [
  "behave.ini",
  ".behaverc",
  "pyproject.toml",
  "setup.cfg",
  "tox.ini",
  "pytest.ini",
];
const FEATURE_DIRS = ["features", "tests", "test"];

interface BehaveStepResult {
  status?: string;
  duration?: number;
  error_message?: string;
}

interface BehaveStep {
  keyword?: string;
  name?: string;
  location?: string;
  result?: BehaveStepResult;
}

interface BehaveElement {
  type?: string;
  name?: string;
  location?: string;
  steps?: BehaveStep[];
}

interface BehaveFeature {
  name?: string;
  location?: string;
  elements?: BehaveElement[];
}

interface PythonScenarioResult {
  name: string;
  uri: string;
  line: number;
  element: BehaveElement;
  used: boolean;
}

function parseLocation(location: string | undefined): { uri: string; line: number } | undefined {
  if (!location) return undefined;
  const colon = location.lastIndexOf(":");
  if (colon < 0) return { uri: location.replace(/^\.\//, ""), line: 0 };
  const uri = location.slice(0, colon).replace(/^\.\//, "").split(pathSep()).join("/");
  const line = Number(location.slice(colon + 1));
  return { uri, line: Number.isFinite(line) ? line : 0 };
}

function pathSep(): string {
  return Deno.build.os === "windows" ? "\\" : "/";
}

function pythonStatus(status: string | undefined): TestStepResultStatus {
  switch ((status ?? "").toLowerCase()) {
    case "passed":
      return "PASSED" as TestStepResultStatus;
    case "failed":
      return "FAILED" as TestStepResultStatus;
    case "skipped":
      return "SKIPPED" as TestStepResultStatus;
    case "pending":
      return "PENDING" as TestStepResultStatus;
    case "undefined":
      return "UNDEFINED" as TestStepResultStatus;
    case "ambiguous":
      return "AMBIGUOUS" as TestStepResultStatus;
    default:
      return "SKIPPED" as TestStepResultStatus;
  }
}

function flattenBehaveScenarios(report: unknown): PythonScenarioResult[] {
  const scenarios: PythonScenarioResult[] = [];
  if (!Array.isArray(report)) return scenarios;
  for (const feature of report as BehaveFeature[]) {
    for (const element of feature.elements ?? []) {
      const type = (element.type ?? "").toLowerCase();
      if (type !== "scenario" && type !== "scenario_outline") continue;
      const loc = parseLocation(element.location) ?? { uri: "", line: 0 };
      scenarios.push({
        name: element.name ?? "",
        uri: loc.uri,
        line: loc.line,
        element,
        used: false,
      });
    }
  }
  return scenarios;
}

function takePythonScenario(
  scenarios: PythonScenarioResult[],
  source: IExternalRuntimeParams["sourcedPickles"][number],
): PythonScenarioResult | undefined {
  const pickle = source.pickle;
  const wantedName = pickle.name;
  const wantedUri = pickle.uri;
  const wantedLine = pickle.location?.line ?? source.location.line;
  const normalizedName = normalizeScenarioName(wantedName);
  const candidates = scenarios.filter((candidate) => !candidate.used);
  let found = candidates.find((candidate) =>
    candidate.name === wantedName &&
    candidate.uri === wantedUri &&
    candidate.line === wantedLine
  );
  found ??= candidates.find((candidate) =>
    candidate.name === wantedName && candidate.uri === wantedUri
  );
  found ??= candidates.find((candidate) =>
    normalizeScenarioName(candidate.name) === normalizedName
  );
  if (found) found.used = true;
  return found;
}

function pythonSteps(
  source: IExternalRuntimeParams["sourcedPickles"][number],
  element: BehaveElement,
): RuntimeStepOutcome[] {
  const count = source.pickle.steps.length;
  const lines = pickleStepLines(source);
  const reportSteps = element.steps ?? [];
  const byLine = new Map<number, BehaveStep>();
  reportSteps.forEach((step, index) => {
    const loc = parseLocation(step.location);
    if (loc?.line) byLine.set(loc.line, step);
    const fallbackLine = lines[index];
    if (fallbackLine && !byLine.has(fallbackLine)) byLine.set(fallbackLine, step);
  });
  return source.pickle.steps.map((_, index) => {
    const step = byLine.get(lines[index]) ?? reportSteps[index];
    if (!step?.result) return { status: "SKIPPED" as TestStepResultStatus };
    const status = pythonStatus(step.result.status);
    const duration = typeof step.result.duration === "number"
      ? Math.max(0, Math.round(step.result.duration * 1000))
      : 0;
    return {
      status,
      message: step.result.error_message?.trim() || undefined,
      durationMs: duration,
    };
  });
}

function behaveRuntime(root: string, signal: AbortSignal): IExternalRuntimeFactory {
  return {
    async create(params) {
      return {
        async run() {
          const tempDir = await Deno.makeTempDir({ prefix: "pepperoni-python-" });
          const jsonPath = pathJoin(tempDir, "behave.json");
          try {
            const child = spawn(
              "behave",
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

            let report: unknown;
            try {
              report = JSON.parse(await Deno.readTextFile(jsonPath));
            } catch (error) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `behave exited with code ${status.code}: ${
                    error instanceof Error ? error.message : String(error)
                  }\n${outputTail.split(/\r?\n/).slice(-30).join("\n")}`,
                },
              };
            }

            const scenarios = flattenBehaveScenarios(report);
            const outcomes = new Map<
              IExternalRuntimeParams["sourcedPickles"][number],
              RuntimeCaseOutcome
            >();
            for (const source of params.sourcedPickles) {
              const found = takePythonScenario(scenarios, source);
              if (!found) continue;
              const steps = pythonSteps(source, found.element);
              const durationMs = steps.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
              outcomes.set(source, { steps, durationMs });
            }

            if (outcomes.size === 0) {
              return {
                success: false,
                exception: {
                  type: "ProcessExited",
                  message: `behave exited with code ${status.code} without matching scenarios\n${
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

function pathJoin(a: string, b: string): string {
  const sep = pathSep();
  return a.endsWith(sep) ? `${a}${b}` : `${a}${sep}${b}`;
}

/** Python / Behave / pytest-bdd projects. */
export const python: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: (root, signal) => behaveRuntime(root, signal),
};
