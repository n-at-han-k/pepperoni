import { scan, shareReplay, skip, startWith, Subject, type Observable } from "rxjs";
import {
  applyRunEvent,
  EMPTY_RUN_STATE,
  type RunEvent,
  type RunState,
} from "./run_state.ts";

/**
 * Observable run state. Events flow through an RxJS `scan`; React reads the
 * latest snapshot with `useSyncExternalStore`.
 */
export interface RunStore {
  readonly state$: Observable<RunState>;
  readonly dispatch: (event: RunEvent) => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => RunState;
}

export function createRunStore(): RunStore {
  const events$ = new Subject<RunEvent>();
  const state$ = events$.pipe(
    scan(applyRunEvent, EMPTY_RUN_STATE),
    startWith(EMPTY_RUN_STATE),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  let snapshot: RunState = EMPTY_RUN_STATE;
  state$.subscribe((state) => {
    snapshot = state;
  });

  return {
    state$,
    dispatch: (event) => events$.next(event),
    subscribe(listener) {
      const subscription = state$.pipe(skip(1)).subscribe(() => listener());
      return () => subscription.unsubscribe();
    },
    getSnapshot: () => snapshot,
  };
}
