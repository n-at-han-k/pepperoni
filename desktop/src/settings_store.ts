import {scan, shareReplay, skip, startWith, Subject, type Observable} from "rxjs";

export interface Settings {
  saveResults: boolean;
}

export const DEFAULT_SETTINGS: Settings = {saveResults: false};

/** UI settings observed from the server. */
export interface SettingsStore {
  readonly settings$: Observable<Settings>;
  readonly setSettings: (patch: Partial<Settings>) => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => Settings;
}

export function createSettingsStore(initial: Settings = DEFAULT_SETTINGS): SettingsStore {
  const updates$ = new Subject<Partial<Settings>>();
  const settings$ = updates$.pipe(
    scan((previous, patch) => ({...previous, ...patch}), initial),
    startWith(initial),
    shareReplay({bufferSize: 1, refCount: false}),
  );

  let snapshot = initial;
  settings$.subscribe((settings) => {
    snapshot = settings;
  });

  return {
    settings$,
    setSettings: (patch) => updates$.next(patch),
    subscribe(listener) {
      const subscription = settings$.pipe(skip(1)).subscribe(() => listener());
      return () => subscription.unsubscribe();
    },
    getSnapshot: () => snapshot,
  };
}
