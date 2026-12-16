import { scan, shareReplay, skip, startWith, Subject, type Observable } from "rxjs";
import type { TestView } from "./types.ts";

/** Test list observed from the server's filesystem watcher. */
export interface TestStore {
  readonly tests$: Observable<TestView[]>;
  readonly setTests: (tests: TestView[]) => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => TestView[];
}

export function createTestStore(initial: TestView[]): TestStore {
  const updates$ = new Subject<TestView[]>();
  const tests$ = updates$.pipe(
    scan((_previous, tests) => tests, initial),
    startWith(initial),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  let snapshot = initial;
  tests$.subscribe((tests) => {
    snapshot = tests;
  });

  return {
    tests$,
    setTests: (tests) => updates$.next(tests),
    subscribe(listener) {
      const subscription = tests$.pipe(skip(1)).subscribe(() => listener());
      return () => subscription.unsubscribe();
    },
    getSnapshot: () => snapshot,
  };
}
