import {
  catchError,
  concatMap,
  EMPTY,
  from,
  Subject,
  type Subscription,
} from "rxjs";
import type { RunSelection } from "./run_state.ts";

export interface RunControls {
  run(selection?: RunSelection): void;
  stop(): void;
  setSaveResults(enabled: boolean): void;
  openFile(path: string, line?: number, column?: number): void;
  dispose(): void;
}

type RunCommand =
  | { type: "run"; selection: RunSelection }
  | { type: "stop" }
  | { type: "saveResults"; enabled: boolean }
  | { type: "open"; path: string; line?: number; column?: number };

async function sendCommand(command: RunCommand): Promise<void> {
  let response: Response;
  if (command.type === "run") {
    response = await fetch("/api/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command.selection),
    });
  } else if (command.type === "saveResults") {
    response = await fetch("/api/save-results", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: command.enabled }),
    });
  } else if (command.type === "stop") {
    response = await fetch("/api/stop", { method: "POST" });
  } else {
    response = await fetch("/api/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: command.path,
        line: command.line,
        column: command.column,
      }),
    });
  }

  if (!response.ok) {
    const text = await response.text();
    console.warn(`pepperoni: ${command.type} failed (${response.status}): ${text}`);
  }
}

/** RxJS command stream: serializes run/stop requests to the local server. */
export function createRunControls(): RunControls {
  const commands$ = new Subject<RunCommand>();
  const subscription: Subscription = commands$.pipe(
    concatMap((command) =>
      from(sendCommand(command)).pipe(
        catchError((error) => {
          console.error("pepperoni: command failed", error);
          return EMPTY;
        }),
      )
    ),
  ).subscribe();

  return {
    run: (selection = {}) => commands$.next({ type: "run", selection }),
    stop: () => commands$.next({ type: "stop" }),
    setSaveResults: (enabled) => commands$.next({ type: "saveResults", enabled }),
    openFile: (path, line, column) => commands$.next({ type: "open", path, line, column }),
    dispose: () => {
      subscription.unsubscribe();
      commands$.complete();
    },
  };
}
