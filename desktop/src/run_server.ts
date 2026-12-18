import type { Envelope, Exception, Pickle, Timestamp } from "@cucumber/messages";
import type { Runner, Selection } from "../runner.ts";
import {
  applyRunEvent,
  EMPTY_RUN_STATE,
  testKey,
  type RunEvent,
  type RunState,
  type RunStatus,
  type StepState,
  type TestStatus,
} from "./run_state.ts";

interface TestCaseInfo {
  key: string;
  /** testStepId -> index of the corresponding pickle step */
  stepIndex: Map<string, number>;
}

interface Attempt {
  key: string;
  testCaseId: string;
  startedAt: number;
  steps: Map<number, StepState>;
  hookStatuses: TestStatus[];
  hookMessages: string[];
}

const SEVERITY: Record<TestStatus, number> = {
  unknown: 0,
  passed: 1,
  skipped: 2,
  pending: 3,
  undefined: 4,
  ambiguous: 5,
  failed: 6,
  running: 0,
};

function timestampMs(timestamp?: Timestamp): number | undefined {
  if (!timestamp) return undefined;
  return timestamp.seconds * 1000 + Math.round(timestamp.nanos / 1_000_000);
}

function durationMs(duration?: { seconds: number; nanos: number }): number | undefined {
  if (!duration) return undefined;
  return Math.round(duration.seconds * 1000 + duration.nanos / 1_000_000);
}

function mapStatus(status: unknown): TestStatus {
  const value = String(status).toLowerCase();
  return value in SEVERITY ? value as TestStatus : "unknown";
}

function worstStatus(statuses: TestStatus[]): TestStatus {
  if (statuses.length === 0) return "passed";
  return statuses.reduce((worst, status) =>
    SEVERITY[status] > SEVERITY[worst] ? status : worst
  );
}

function formatException(exception?: Exception): string | undefined {
  if (!exception) return undefined;
  return exception.message || exception.type || undefined;
}

/** Owns the active test run, folds Cucumber envelopes into run events, and fans them out to SSE clients. */
export class RunController {
  readonly #runner: Runner;
  #state: RunState = EMPTY_RUN_STATE;
  #listeners = new Set<(event: RunEvent) => void>();
  #active = false;
  #stopRequested = false;

  readonly #resultsPath?: string;
  #saveTimer?: ReturnType<typeof setTimeout>;

  constructor(runner: Runner, resultsPath?: string, initialState?: RunState) {
    this.#runner = runner;
    this.#resultsPath = resultsPath;
    if (initialState) this.#state = initialState;
  }

  /** Enable/disable persistence: dump current results now, or delete the file. */
  setSaveResults(enabled: boolean): void {
    this.#emit({ type: "saveResultsChanged", enabled });
    if (!this.#resultsPath) return;
    if (enabled) {
      this.#dumpResults();
    } else {
      if (this.#saveTimer) clearTimeout(this.#saveTimer);
      Deno.remove(this.#resultsPath).catch(() => {});
    }
  }

  #dumpResults(): void {
    if (!this.#resultsPath) return;
    const { tests, runKeys } = this.#state;
    Deno.writeTextFile(this.#resultsPath, JSON.stringify({ tests, runKeys }, null, 2)).catch(() => {});
  }

  #scheduleDump(): void {
    if (!this.#state.saveResults || !this.#resultsPath) return;
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => this.#dumpResults(), 250);
  }

  get state(): RunState {
    return this.#state;
  }

  get running(): boolean {
    return this.#active;
  }

  subscribe(listener: (event: RunEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #emit(event: RunEvent): void {
    this.#state = applyRunEvent(this.#state, event);
    this.#scheduleDump();
    for (const listener of [...this.#listeners]) {
      try {
        listener(event);
      } catch {
        // A disconnected client should not stop the run.
      }
    }
  }

  /** Start a run; returns the new run id, or undefined if one is already active. */
  start(selection: Selection): string | undefined {
    if (this.#active) return undefined;
    const runId = crypto.randomUUID();
    this.#active = true;
    this.#stopRequested = false;
    this.#emit({ type: "runStarted", runId });
    void this.#run(selection, Date.now());
    return runId;
  }

  /** Drop/clear results for tests that changed or no longer exist. */
  syncTests(keys: string[], clear: string[] = []): void {
    this.#emit({ type: "syncTests", keys, clear });
  }

  /** Request that the running test process be stopped. */
  stop(): boolean {
    if (!this.#active) return false;
    this.#stopRequested = true;
    this.#runner.stop();
    return true;
  }

  async #run(selection: Selection, startedAt: number): Promise<void> {
    const pickles = new Map<string, Pickle>();
    const pickleKeys = new Map<string, string>();
    const testCases = new Map<string, TestCaseInfo>();
    const attempts = new Map<string, Attempt>();
    let finished = false;

    const settlePending = (status: TestStatus, message?: string) => {
      for (const attempt of attempts.values()) {
        for (const [index, step] of attempt.steps) {
          if (step.status !== "running") continue;
          attempt.steps.set(index, { ...step, status: "skipped" });
          this.#emit({
            type: "stepFinished",
            key: attempt.key,
            step: index,
            status: "skipped",
          });
        }
        const steps: Record<number, StepState> = {};
        for (const [index, step] of attempt.steps) steps[index] = step;
        this.#emit({
          type: "testFinished",
          key: attempt.key,
          status,
          message,
          steps,
        });
      }
      attempts.clear();
    };

    const onEnvelope = (envelope: Envelope) => {
      if (envelope.pickle) {
        const pickle = envelope.pickle;
        pickles.set(pickle.id, pickle);
        pickleKeys.set(
          pickle.id,
          testKey({ uri: pickle.uri, line: pickle.location?.line ?? 0 }),
        );
        return;
      }

      if (envelope.testCase) {
        const testCase = envelope.testCase;
        const pickle = pickles.get(testCase.pickleId);
        const key = pickleKeys.get(testCase.pickleId);
        if (!pickle || !key) return;
        const stepIndex = new Map<string, number>();
        for (const testStep of testCase.testSteps) {
          if (!testStep.pickleStepId) continue;
          const index = pickle.steps.findIndex((step) => step.id === testStep.pickleStepId);
          if (index >= 0) stepIndex.set(testStep.id, index);
        }
        testCases.set(testCase.id, { key, stepIndex });
        return;
      }

      if (envelope.testCaseStarted) {
        const started = envelope.testCaseStarted;
        const testCase = testCases.get(started.testCaseId);
        if (!testCase) return;
        attempts.set(started.id, {
          key: testCase.key,
          testCaseId: started.testCaseId,
          startedAt: timestampMs(started.timestamp) ?? Date.now(),
          steps: new Map(),
          hookStatuses: [],
          hookMessages: [],
        });
        this.#emit({ type: "testStarted", key: testCase.key });
        return;
      }

      if (envelope.testStepStarted) {
        const startedStep = envelope.testStepStarted;
        const attempt = attempts.get(startedStep.testCaseStartedId);
        if (!attempt) return;
        const testCase = testCases.get(attempt.testCaseId);
        const index = testCase?.stepIndex.get(startedStep.testStepId);
        if (index !== undefined) {
          attempt.steps.set(index, { status: "running" });
          this.#emit({ type: "stepStarted", key: attempt.key, step: index });
        }
        return;
      }

      if (envelope.testStepFinished) {
        const finishedStep = envelope.testStepFinished;
        const attempt = attempts.get(finishedStep.testCaseStartedId);
        if (!attempt) return;
        const result = finishedStep.testStepResult;
        const status = mapStatus(result.status);
        const stepDuration = durationMs(result.duration);
        const message = result.message || formatException(result.exception);
        const testCase = testCases.get(attempt.testCaseId);
        const index = testCase?.stepIndex.get(finishedStep.testStepId);
        if (index !== undefined) {
          attempt.steps.set(index, { status, durationMs: stepDuration, message });
          this.#emit({
            type: "stepFinished",
            key: attempt.key,
            step: index,
            status,
            durationMs: stepDuration,
            message,
          });
        } else {
          attempt.hookStatuses.push(status);
          if (!message) return;
          if (status !== "passed" && status !== "skipped") {
            attempt.hookMessages.push(message);
          }
        }
        return;
      }

      if (envelope.testCaseFinished) {
        const finishedCase = envelope.testCaseFinished;
        const attempt = attempts.get(finishedCase.testCaseStartedId);
        if (!attempt) return;
        attempts.delete(finishedCase.testCaseStartedId);
        const statuses = [...attempt.steps.values()].map((step) => step.status)
          .concat(attempt.hookStatuses);
        const status = worstStatus(statuses);
        const finishedAt = timestampMs(finishedCase.timestamp) ?? Date.now();
        const steps: Record<number, StepState> = {};
        for (const [index, step] of attempt.steps) steps[index] = step;
        this.#emit({
          type: "testFinished",
          key: attempt.key,
          status,
          durationMs: Math.max(0, Math.round(finishedAt - attempt.startedAt)),
          message: attempt.hookMessages.join("\n") || undefined,
          steps,
        });
        return;
      }

      if (envelope.testRunFinished) {
        const finish = envelope.testRunFinished;
        finished = true;
        if (this.#stopRequested) {
          settlePending("skipped");
          this.#emit({
            type: "runFinished",
            status: "stopped",
            durationMs: Date.now() - startedAt,
          });
        } else {
          const status: RunStatus = finish.success ? "passed" : "failed";
          this.#emit({
            type: "runFinished",
            status,
            durationMs: Date.now() - startedAt,
            message: finish.message || formatException(finish.exception),
          });
        }
      }
    };

    try {
      const result = await this.#runner.start(selection, onEnvelope);
      if (!finished) {
        if (this.#stopRequested) {
          settlePending("skipped");
          this.#emit({
            type: "runFinished",
            status: "stopped",
            durationMs: Date.now() - startedAt,
          });
        } else {
          settlePending("failed", "Run ended before tests finished");
          this.#emit({
            type: "runFinished",
            status: result?.success ? "passed" : "failed",
            durationMs: Date.now() - startedAt,
          });
        }
      }
    } catch (error) {
      if (!finished) {
        if (this.#stopRequested) {
          settlePending("skipped");
          this.#emit({
            type: "runFinished",
            status: "stopped",
            durationMs: Date.now() - startedAt,
          });
        } else {
          const message = error instanceof Error ? error.message : String(error);
          settlePending("failed", message);
          this.#emit({
            type: "runFinished",
            status: "errored",
            durationMs: Date.now() - startedAt,
            message,
          });
        }
      }
    } finally {
      this.#active = false;
      this.#stopRequested = false;
    }
  }
}
