import type { IExternalRuntimeFactory, IExternalRuntimeParams } from "@cucumber/cucumber/api";
import type { Envelope, Pickle, TestStepResultStatus } from "@cucumber/messages";
import { spawn } from "./process.ts";

export interface AggregateResult {
  success: boolean;
  output: string;
}

export interface AggregateStepOutcome {
  status: TestStepResultStatus;
  message?: string;
}

type SourcedPickle = IExternalRuntimeParams["sourcedPickles"][number];

/** Run a command in `root`, capturing stdout+stderr tail as `output`. */
export async function collectCommand(
  root: string,
  signal: AbortSignal,
  cmd: string,
  args: string[],
): Promise<AggregateResult> {
  const child = spawn(cmd, args, root, signal);
  let output = "";
  for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
    output += line + "\n";
  }
  const status = await child.status;
  return { success: status.success, output: output + child.stderr() };
}

/** First line of `output` containing `needle`, trimmed; else the last non-empty line. */
export function messageFrom(output: string, needle: string): string {
  const lines = output.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => l.includes(needle)) ?? lines[lines.length - 1] ?? needle;
}

/**
 * Outcomes for runners whose output is a single aggregate result (exit code
 * plus text) rather than per-scenario messages: adapters supply how to run
 * the project once and how each submitted pickle's steps map onto that
 * result. Envelopes are emitted for exactly the submitted pickles, the same
 * contract every adapter receives through `sourcedPickles`.
 */
export function aggregateRuntime(
  run: (files: string[]) => Promise<AggregateResult>,
  stepsFor: (source: SourcedPickle, result: AggregateResult) => AggregateStepOutcome[],
): IExternalRuntimeFactory {
  return {
    async create(params) {
      const { eventBroadcaster, newId, sourcedPickles, testRunStartedId, options } = params;
      const emit = (envelope: Envelope) => eventBroadcaster.emit("envelope", envelope);
      const files = [...new Set(sourcedPickles.map((s) => s.pickle.uri))];
      let result: AggregateResult;
      try {
        result = await run(files);
      } catch (error) {
        result = {
          success: false,
          output: error instanceof Error ? error.message : String(error),
        };
      }
      const strict = options.strict !== false;

      return {
        async run() {
          let failed = false;
          for (const source of sourcedPickles) {
            const pickle: Pickle = source.pickle;
            const testCaseId = newId();
            const stepIds = pickle.steps.map(() => newId());
            emit({
              testCase: {
                id: testCaseId,
                pickleId: pickle.id,
                testRunStartedId,
                testSteps: pickle.steps.map((step, i) => ({
                  id: stepIds[i],
                  pickleStepId: step.id,
                  stepDefinitionIds: [],
                })),
              },
            });
            const startedMs = Date.now();
            const testCaseStartedId = newId();
            emit({
              testCaseStarted: {
                id: testCaseStartedId,
                testCaseId,
                attempt: 0,
                timestamp: { seconds: Math.floor(startedMs / 1000), nanos: (startedMs % 1000) * 1_000_000 },
              },
            });
            const outcomes = stepsFor(source, result);
            pickle.steps.forEach((_step, i) => {
              const outcome = outcomes[i] ?? { status: "SKIPPED" as TestStepResultStatus };
              const ts = {
                seconds: Math.floor(startedMs / 1000),
                nanos: (startedMs % 1000) * 1_000_000,
              };
              emit({
                testStepStarted: {
                  testCaseStartedId,
                  testStepId: stepIds[i],
                  timestamp: ts,
                },
              });
              if (
                outcome.status === "FAILED" || outcome.status === "AMBIGUOUS" ||
                outcome.status === "UNKNOWN" ||
                (strict && (outcome.status === "PENDING" || outcome.status === "UNDEFINED"))
              ) failed = true;
              emit({
                testStepFinished: {
                  testCaseStartedId,
                  testStepId: stepIds[i],
                  testStepResult: {
                    status: outcome.status,
                    duration: { seconds: 0, nanos: 0 },
                    message: outcome.message,
                    exception: outcome.message
                      ? { type: "Error", message: outcome.message }
                      : undefined,
                  },
                  timestamp: ts,
                },
              });
            });
            emit({
              testCaseFinished: {
                testCaseStartedId,
                willBeRetried: false,
                timestamp: {
                  seconds: Math.floor(startedMs / 1000),
                  nanos: (startedMs % 1000) * 1_000_000,
                },
              },
            });
          }
          return { success: !failed };
        },
      };
    },
  };
}

/** All steps passed when the aggregate run succeeded; otherwise the first step failed with `message` and the rest were skipped. */
export function aggregateSteps(
  source: SourcedPickle,
  result: AggregateResult,
  message: string,
): AggregateStepOutcome[] {
  if (result.success) {
    return source.pickle.steps.map(() => ({ status: "PASSED" as TestStepResultStatus }));
  }
  return source.pickle.steps.map((_, i) =>
    i === 0
      ? { status: "FAILED" as TestStepResultStatus, message }
      : { status: "SKIPPED" as TestStepResultStatus }
  );
}
