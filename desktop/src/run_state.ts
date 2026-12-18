/** Live run state shared by the server stream and the hydrated tree. */
import type { TestView } from "./types.ts";

export type TestStatus =
  | "pending"
  | "running"
  | "passed"
  | "failed"
  | "skipped"
  | "undefined"
  | "ambiguous"
  | "unknown";

export type RunStatus = "idle" | "running" | "passed" | "failed" | "stopped" | "errored";

export interface StepState {
  status: TestStatus;
  durationMs?: number;
  message?: string;
}

export interface TestState {
  status: TestStatus;
  durationMs?: number;
  message?: string;
  steps: Record<number, StepState>;
}

export interface RunState {
  status: RunStatus;
  runId?: string;
  durationMs?: number;
  message?: string;
  /** Latest result per test, across runs; cleared only when a test changes. */
  tests: Record<string, TestState>;
  /** Keys belonging to the current/last run, for run-scoped summaries. */
  runKeys?: string[];
  /** Whether results are persisted to disk (see RunController). */
  saveResults?: boolean;
}

/** The subset of a run request sent from the UI. */
export interface RunSelection {
  paths?: string[];
  names?: string[];
  tags?: string;
}

export const EMPTY_RUN_STATE: RunState = { status: "idle", tests: {} };

/** Stable key for a test across `list()` calls and run events. */
export function testKey(test: { uri: string; line: number }): string {
  return `${test.uri}:${test.line}`;
}

/** Events pushed from the server over SSE. */
export type RunEvent =
  | {
    type: "snapshot";
    state: RunState;
    tests?: TestView[];
    testsRevision?: number;
    runRevision?: number;
  }
  | { type: "syncTests"; keys: string[]; clear?: string[] }
  | { type: "runStarted"; runId?: string }
  | { type: "saveResultsChanged"; enabled: boolean }
  | { type: "testStarted"; key: string }
  | { type: "stepStarted"; key: string; step: number }
  | {
    type: "stepFinished";
    key: string;
    step: number;
    status: TestStatus;
    durationMs?: number;
    message?: string;
  }
  | {
    type: "testFinished";
    key: string;
    status: TestStatus;
    durationMs?: number;
    message?: string;
    steps?: Record<number, StepState>;
  }
  | { type: "runFinished"; status: RunStatus; durationMs?: number; message?: string };

/** All SSE events, including test-list updates from the filesystem watcher. */
export type ServerEvent =
  | RunEvent
  | { type: "tests"; tests: TestView[] };

export function applyRunEvent(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case "snapshot":
      return event.state;

    case "syncTests": {
      const allowed = new Set(event.keys);
      const cleared = new Set(event.clear ?? []);
      const tests: Record<string, TestState> = {};
      let changed = false;
      for (const [key, value] of Object.entries(state.tests)) {
        if (!allowed.has(key) || cleared.has(key)) {
          changed = true;
          continue;
        }
        tests[key] = value;
      }
      return changed ? { ...state, tests } : state;
    }

    case "saveResultsChanged":
      return { ...state, saveResults: event.enabled };

    case "runStarted":
      return { ...state, status: "running", runId: event.runId, runKeys: [], durationMs: undefined, message: undefined };

    case "testStarted":
      return {
        ...state,
        status: "running",
        runKeys: state.runKeys?.includes(event.key) ? state.runKeys : [...(state.runKeys ?? []), event.key],
        tests: {
          ...state.tests,
          [event.key]: {
            status: "running",
            steps: {},
          },
        },
      };

    case "stepStarted": {
      const previous = state.tests[event.key] ?? { status: "running" as const, steps: {} };
      return {
        ...state,
        status: "running",
        tests: {
          ...state.tests,
          [event.key]: {
            ...previous,
            status: "running",
            steps: {
              ...previous.steps,
              [event.step]: { status: "running" },
            },
          },
        },
      };
    }

    case "stepFinished": {
      const previous = state.tests[event.key] ?? { status: "running" as const, steps: {} };
      return {
        ...state,
        status: "running",
        tests: {
          ...state.tests,
          [event.key]: {
            ...previous,
            steps: {
              ...previous.steps,
              [event.step]: {
                status: event.status,
                durationMs: event.durationMs,
                message: event.message,
              },
            },
          },
        },
      };
    }

    case "testFinished": {
      const previous = state.tests[event.key];
      return {
        ...state,
        tests: {
          ...state.tests,
          [event.key]: {
            status: event.status,
            durationMs: event.durationMs,
            message: event.message,
            steps: event.steps ?? previous?.steps ?? {},
          },
        },
      };
    }

    case "runFinished":
      return {
        ...state,
        status: event.status,
        durationMs: event.durationMs,
        message: event.message,
      };
  }
}
