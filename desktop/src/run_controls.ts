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
  dispose(): void;
}

type RunCommand = { type: "run"; selection: RunSelection } | { type: "stop" };

async function sendCommand(command: RunCommand): Promise<void> {
  const response = command.type === "run"
    ? await fetch("/api/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command.selection),
    })
    : await fetch("/api/stop", { method: "POST" });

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
    dispose: () => {
      subscription.unsubscribe();
      commands$.complete();
    },
  };
}
