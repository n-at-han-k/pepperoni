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


const CONFIG_FILES = ["Cargo.toml"];
const FEATURE_DIRS = ["features", "tests"];

interface RustParsedStep extends RuntimeStepOutcome {
  text?: string;
}

interface RustScenarioResult {
  name: string;
  steps: RustParsedStep[];
  used: boolean;
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

function parseRustScenarios(output: string): RustScenarioResult[] {
  const scenarios: RustScenarioResult[] = [];
  let current: RustScenarioResult | undefined;
  let currentStep: RustParsedStep | undefined;

  for (const raw of stripAnsi(output).split(/\r?\n/)) {
    const line = raw.trim();
    const scenarioMatch = raw.match(/^\s*(Scenario(?: Outline)?|Example):\s*(.+?)\s*$/);
    if (scenarioMatch) {
      current = { name: scenarioMatch[2], steps: [], used: false };
      scenarios.push(current);
      currentStep = undefined;
      continue;
    }
    if (line.startsWith("Feature:") || line.startsWith("[Summary]")) {
      current = undefined;
      currentStep = undefined;
      continue;
    }
    if (!current) continue;

    const stepMatch = raw.match(
      /^\s*([✔✘?])\s+(Given|When|Then|And|But|\*)\s+(.*?)\s*$/,
    );
    if (stepMatch) {
      const symbol = stepMatch[1];
      const text = stepMatch[3].trim();
      let status = "SKIPPED" as TestStepResultStatus;
      if (symbol === "✔") status = "PASSED" as TestStepResultStatus;
      else if (symbol === "✘") status = "FAILED" as TestStepResultStatus;
      currentStep = { status, text };
      current.steps.push(currentStep);
      continue;
    }
    if (!currentStep) continue;

    const captured = raw.match(/Step panicked\. Captured output:\s*(.*)$/);
    if (captured) {
      currentStep.message = captured[1].trim();
      continue;
    }
    if (line.startsWith("Step skipped:")) {
      currentStep.status = "SKIPPED" as TestStepResultStatus;
      continue;
    }
    if (line.startsWith("Step failed:")) {
      continue;
    }
    if (/^(Defined|Matched):/.test(line)) continue;
    if (
      line &&
      currentStep.status !== "PASSED" &&
      currentStep.status !== "SKIPPED" &&
      !currentStep.message
    ) {
      currentStep.message = line;
    }
  }
  return scenarios;
}

function rustStepsFor(
  source: IExternalRuntimeParams["sourcedPickles"][number],
  scenario: RustScenarioResult,
): RuntimeStepOutcome[] {
  const outcomes: RuntimeStepOutcome[] = [];
  let parsedIndex = 0;
  for (const step of source.pickle.steps) {
    let found = -1;
    for (let i = parsedIndex; i < scenario.steps.length; i++) {
      if (scenario.steps[i].text === step.text) {
        found = i;
        break;
      }
    }
    if (found >= 0) {
      const parsed = scenario.steps[found];
      outcomes.push({
        status: parsed.status,
        message: parsed.message,
        durationMs: parsed.durationMs,
      });
      parsedIndex = found + 1;
    } else if (parsedIndex < scenario.steps.length) {
      const parsed = scenario.steps[parsedIndex++];
      outcomes.push({
        status: parsed.status,
        message: parsed.message,
        durationMs: parsed.durationMs,
      });
    } else {
      outcomes.push({ status: "SKIPPED" as TestStepResultStatus });
    }
  }
  return outcomes;
}

function rustRuntime(root: string, signal: AbortSignal): IExternalRuntimeFactory {
  return {
    async create(params) {
      return {
        async run() {
          const child = spawn(
            "cargo",
            ["run", "--quiet", "--", "--color", "never"],
            root,
            signal,
          );
          const stdoutLines: string[] = [];
          for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
            stdoutLines.push(line);
            if (stdoutLines.length > 500) stdoutLines.shift();
          }
          const status = await child.status;
          const stdout = stdoutLines.join("\n");
          const stderr = child.stderr();
          const scenarios = parseRustScenarios(stdout);

          const outcomes = new Map<
            IExternalRuntimeParams["sourcedPickles"][number],
            RuntimeCaseOutcome
          >();
          for (const source of params.sourcedPickles) {
            const wanted = normalizeScenarioName(source.pickle.name);
            const scenario = scenarios.find((candidate) =>
              !candidate.used &&
              (candidate.name === source.pickle.name ||
                normalizeScenarioName(candidate.name) === wanted)
            );
            if (!scenario) continue;
            scenario.used = true;
            outcomes.set(source, {
              steps: rustStepsFor(source, scenario),
              durationMs: 0,
            });
          }

          if (outcomes.size === 0) {
            const tail = [stdout, stderr].filter(Boolean).join("\n")
              .split(/\r?\n/).slice(-30).join("\n");
            return {
              success: false,
              exception: {
                type: "ProcessExited",
                message: `cargo run exited with code ${status.code}\n${tail}`,
              },
            };
          }
          return emitRuntimeOutcomes(params, (source) => outcomes.get(source));
        },
      };
    },
  };
}

/** Rust / cucumber-rs projects. */
export const rust: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: (root, signal) => rustRuntime(root, signal),
};
