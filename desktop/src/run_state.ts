/** Live run state shared by the server stream and the hydrated tree. */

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
  tests: Record<string, TestState>;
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
  | { type: "snapshot"; state: RunState }
  | { type: "runStarted"; runId?: string }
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

export function applyRunEvent(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case "snapshot":
      return event.state;

    case "runStarted":
      return { status: "running", runId: event.runId, tests: {} };

    case "testStarted":
      return {
        ...state,
        status: "running",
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
