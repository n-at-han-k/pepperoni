import { fromEvent, map, type Subscription } from "rxjs";
import type { RunEvent } from "./run_state.ts";
import type { RunStore } from "./run_store.ts";

function parseRunEvent(data: string): RunEvent | undefined {
  try {
    const value = JSON.parse(data) as Partial<RunEvent>;
    return typeof value?.type === "string" ? value as RunEvent : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Subscribe the run store to the server's SSE stream. `EventSource` handles
 * reconnects itself; the server sends a `snapshot` as the first event after
 * every connection, which resets state cleanly.
 */
export function connectRunEvents(store: RunStore, url = "/api/events"): () => void {
  const source = new EventSource(url);
  const subscription: Subscription = fromEvent<MessageEvent>(source, "message")
    .pipe(map((event) => parseRunEvent(String(event.data))))
    .subscribe((event) => {
      if (event) store.dispatch(event);
    });

  return () => {
    subscription.unsubscribe();
    source.close();
  };
}
