import { fromEvent, map, type Subscription } from "rxjs";
import type { ServerEvent } from "./run_state.ts";
import type { RunStore } from "./run_store.ts";
import type { TestStore } from "./test_store.ts";

function parseServerEvent(data: string): ServerEvent | undefined {
  try {
    const value = JSON.parse(data) as Partial<ServerEvent>;
    return typeof value?.type === "string" ? value as ServerEvent : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Subscribe the stores to the server's SSE stream. `EventSource` handles
 * reconnects itself; the server sends a `snapshot` as the first event after
 * every connection, which resets state cleanly.
 */
export function connectRunEvents(
  runStore: RunStore,
  testStore: TestStore,
  url = "/api/events",
): () => void {
  const source = new EventSource(url);
  const subscription: Subscription = fromEvent<MessageEvent>(source, "message")
    .pipe(map((event) => parseServerEvent(String(event.data))))
    .subscribe((event) => {
      if (!event) return;
      if (event.type === "tests") {
        testStore.setTests(event.tests);
        return;
      }
      runStore.dispatch(event);
      if (event.type === "snapshot" && event.tests) {
        testStore.setTests(event.tests);
      }
    });

  return () => {
    subscription.unsubscribe();
    source.close();
  };
}
