import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Tree } from "./components/tree.tsx";
import {
  EMPTY_RUN_STATE,
  testKey,
  type RunState,
  type StepState,
  type TestState,
} from "./run_state.ts";
import type { RunControls } from "./run_controls.ts";
import type { RunStore } from "./run_store.ts";
import type { TestStore } from "./test_store.ts";
import { DEFAULT_SETTINGS, type Settings, type SettingsStore } from "./settings_store.ts";
import {Toggle} from "./components/Toggle.tsx";
import {Spinner} from "./components/spinner.tsx";
import type { StepView, TestView } from "./types.ts";

const noopSubscribe = () => () => {};
const emptyRunState = () => EMPTY_RUN_STATE;

/** Open a collapsed node the first time it (or a descendant) starts running. */
function useAutoOpen(shouldOpen: boolean): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (shouldOpen) setOpen(true);
  }, [shouldOpen]);
  return [open, setOpen];
}

function testIsRunning(key: string, run: RunState): boolean {
  return run.tests[key]?.status === "running";
}

/** Subscribe to the RxJS-backed run store, with an idle snapshot for SSR. */
function useRunState(store?: RunStore): RunState {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : emptyRunState,
    emptyRunState,
  );
}

/** Subscribe to the live test list, falling back to the initial SSR data. */
function useSettings(store?: SettingsStore): Settings {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => DEFAULT_SETTINGS,
    () => DEFAULT_SETTINGS,
  );
}

function useTests(initial: TestView[], store?: TestStore): TestView[] {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => initial,
    () => initial,
  );
}

const STATUS_ICONS: Record<string, string> = {
  passed: "✓",
  failed: "✗",
  undefined: "?",
  ambiguous: "?",
  unknown: "?",
  errored: "✗",
  pending: "○",
  idle: "○",
  skipped: "⊘",
  stopped: "⊘",
};

/** Status icon shown at the left of a step/scenario label (slot always reserved). */
export function StatusIcon(
  { state }: { state?: { status: string; durationMs?: number; message?: string } },
) {
  if (!state) {
    return (
      <span className="status-icon status-pending" role="img" aria-label="Status: pending">
        ○
      </span>
    );
  }
  const details = [
    state.status,
    state.durationMs != null ? `${state.durationMs}ms` : undefined,
    state.message,
  ].filter(Boolean).join(" · ");

  return (
    <span
      className={`status-icon status-${state.status}`}
      title={details}
      role="img"
      aria-label={`Status: ${state.status}`}
    >
      {state.status === "running" ? <Spinner /> : STATUS_ICONS[state.status] ?? "?"}
    </span>
  );
}

/** Collapse the blank lines Node assertion errors include between sections. */
function formatErrorMessage(message: string): string {
  return message
    .replace(/\r\n?/g, "\n")
    .trim()
    .replace(/\n[ \t]*\n+/g, "\n");
}

function ErrorMessage({ message }: { message?: string }) {
  if (!message) return null;
  return <div className="error-message">{formatErrorMessage(message)}</div>;
}

/** Keep a label button from triggering the Tree row's click/keyboard handlers. */
function stopTreeEvent(event: { stopPropagation(): void }) {
  event.stopPropagation();
}

function RunButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className="run-button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        stopTreeEvent(event);
        onClick?.();
      }}
      onKeyDown={stopTreeEvent}
    >
      ▶
    </button>
  );
}

export function OpenButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick?: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      className="run-button open-button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        stopTreeEvent(event);
        onClick?.();
      }}
      onKeyDown={stopTreeEvent}
    >
      {children}
    </button>
  );
}

function RunToolbar({ run, controls, settingsStore, onJumpToError }: { run: RunState; controls?: RunControls; settingsStore?: SettingsStore; onJumpToError?: () => void }) {
  const settings = useSettings(settingsStore);
  const running = run.status === "running";
  const tests = Object.values(run.tests);
  const passed = tests.filter((test) => test.status === "passed").length;
  const failed = tests.filter((test) =>
    test.status === "failed" || test.status === "undefined" ||
    test.status === "ambiguous" || test.status === "unknown"
  ).length;

  return (
    <div className="toolbar">
      <button
        type="button"
        className="run-button primary"
        disabled={running}
        onClick={() => controls?.run({})}
      >
        Run all
      </button>
      <button
        type="button"
        className="run-button stop"
        disabled={!running}
        onClick={() => controls?.stop()}
      >
        Stop
      </button>
      <Toggle
        label="Save results"
        checked={settings.saveResults}
        onChange={(enabled) => {
          settingsStore?.setSettings({saveResults: enabled});
          controls?.setSaveResults(enabled);
        }}
      />
      {failed > 0 && onJumpToError
        ? (
          <button
            type="button"
            className={`run-status run-status-button status-${run.status}`}
            onClick={onJumpToError}
            title="Scroll to the first error"
          >
            <StatusIcon state={run} />
            {run.status}
          </button>
        )
        : (
          <span className={`run-status status-${run.status}`}>
            <StatusIcon state={run} />
            {run.status}
          </span>
        )}
      {(passed > 0 || failed > 0) && (
        <span className="summary">
          {passed} passed{failed > 0 ? `, ${failed} failed` : ""}
        </span>
      )}
      {run.message && <span className="message">{run.message}</span>}
    </div>
  );
}

/** Colour class for a step keyword, by the phase it signals. */
export function stepKeywordClass(keyword: string): string {
  switch (keyword.trim().toLowerCase()) {
    case "given":
      return "gh-given";
    case "when":
      return "gh-when";
    case "then":
      return "gh-then";
    case "and":
      return "gh-and";
    default:
      return "";
  }
}

/** One step: keyword, text, and an optional doc string or data table. */
export function StepLabel({
  step,
  state,
  controls,
  featureUri,
  id,
}: {
  step: StepView;
  state?: StepState;
  controls?: RunControls;
  featureUri: string;
  id?: string;
}) {
  const definition = step.definition;
  const featureLabel = step.line !== undefined
    ? `Open feature file ${featureUri}:${step.line}`
    : `Open feature file ${featureUri}`;
  const definitionLabel = definition
    ? `Open step definition ${definition.uri}${
      definition.line !== undefined ? `:${definition.line}` : ""
    }`
    : "No step definition found";
  return (
    <span className="node-label step-label" id={id}>
      <span className="node-line">
        <StatusIcon state={state} />
        <span className={`kw ${stepKeywordClass(step.keyword)}`}>{step.keyword}</span>
        {step.text}
        <OpenButton
          label={featureLabel}
          onClick={() => controls?.openFile(featureUri, step.line)}
        >
          ↗
        </OpenButton>
        <OpenButton
          label={definitionLabel}
          disabled={!definition}
          onClick={() =>
            definition && controls?.openFile(definition.uri, definition.line, definition.column)}
        >
          {"{}"}
        </OpenButton>
      </span>
      {step.docString != null && <pre>{step.docString}</pre>}
      {step.rows && (
        <table>
          <tbody>
            {step.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => <td key={c}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorMessage message={state?.message} />
    </span>
  );
}

/** A single scenario / example, expanding into its steps. */
function TestNode({
  test,
  state,
  controls,
  running,
}: {
  test: TestView;
  state?: TestState;
  controls?: RunControls;
  running: boolean;
}) {
  const key = testKey(test);
  const [open, setOpen] = useAutoOpen(state?.status === "running");
  const label = (
    <span className="node-label" id={`test-row-${key}`}>
      <span className="node-line">
        <StatusIcon state={state} />
        {test.name}
        <span className="line">:{test.line}</span>
        {test.tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
        <RunButton
          label={`Run ${test.name}`}
          disabled={running}
          onClick={() => controls?.run({ paths: [key] })}
        />
      </span>
      <ErrorMessage message={state?.message} />
    </span>
  );

  return (
    <Tree label={label} open={open} onUpdate={setOpen} hover>
      {test.steps.map((step, i) => (
        <Tree
          key={i}
          label={
            <StepLabel
              step={step}
              state={state?.steps?.[i]}
              controls={controls}
              featureUri={test.uri}
              id={`step-row-${key}-${i}`}
            />
          }
          open={false}
          hover
        />
      ))}
    </Tree>
  );
}

export interface FeatureGroup {
  uri: string;
  name: string;
  fileName: string;
  tests: TestView[];
}

export interface DirectoryNodeData {
  name: string;
  path: string;
  dirs: Map<string, DirectoryNodeData>;
  features: Map<string, FeatureGroup>;
}

export type ForestEntry =
  | { kind: "directory"; key: string; name: string; dir: DirectoryNodeData }
  | { kind: "feature"; key: string; name: string; feature: FeatureGroup };

/** Directories and feature files interleaved in lexical order at each level. */
export function sortedEntries(node: DirectoryNodeData): ForestEntry[] {
  const entries: ForestEntry[] = [
    ...[...node.dirs.values()].map((dir) => ({
      kind: "directory" as const,
      key: `dir:${dir.path}`,
      name: dir.name,
      dir,
    })),
    ...[...node.features.values()].map((feature) => ({
      kind: "feature" as const,
      key: `feature:${feature.uri}`,
      name: feature.fileName,
      feature,
    })),
  ];
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export function buildForest(tests: TestView[]): DirectoryNodeData {
  const root: DirectoryNodeData = {
    name: "",
    path: "",
    dirs: new Map(),
    features: new Map(),
  };

  // Omit directory segments shared by every feature (e.g. the top-level
  // `features` folder) since they are redundant in the tree.
  const allDirParts = tests.map((test) => test.uri.split("/").slice(0, -1));
  let commonParts = allDirParts[0]?.slice() ?? [];
  for (const parts of allDirParts.slice(1)) {
    let shared = 0;
    while (
      shared < commonParts.length &&
      shared < parts.length &&
      commonParts[shared] === parts[shared]
    ) shared++;
    commonParts = commonParts.slice(0, shared);
  }

  for (const test of tests) {
    const parts = test.uri.split("/");
    const fileName = parts.pop() ?? test.uri;
    const dirParts = parts.slice(commonParts.length);
    const prefixPath = commonParts.join("/");
    let dir = root;
    let dirPath = prefixPath;
    for (const part of dirParts) {
      dirPath = dirPath ? `${dirPath}/${part}` : part;
      let child = dir.dirs.get(part);
      if (!child) {
        child = {
          name: part,
          path: dirPath,
          dirs: new Map(),
          features: new Map(),
        };
        dir.dirs.set(part, child);
      }
      dir = child;
    }
    let feature = dir.features.get(fileName);
    if (!feature) {
      feature = {
        uri: test.uri,
        name: test.feature,
        fileName,
        tests: [],
      };
      dir.features.set(fileName, feature);
    }
    feature.tests.push(test);
  }
  return root;
}

/** Aggregated status for a feature/directory row from descendant scenarios. */
export function aggregateStatus(
  tests: readonly TestView[],
  run: RunState,
): { status: string } | undefined {
  const statuses = tests
    .map((test) => run.tests[testKey(test)]?.status)
    .filter((status) => status !== undefined);
  if (statuses.length === 0) return undefined;
  if (statuses.includes("running")) return { status: "running" };
  if (
    statuses.some((s) =>
      s === "failed" || s === "undefined" || s === "ambiguous" || s === "unknown"
    )
  ) return { status: "failed" };
  if (statuses.includes("passed")) return { status: "passed" };
  if (statuses.includes("skipped")) return { status: "skipped" };
  return { status: "pending" };
}

function collectTests(node: DirectoryNodeData): TestView[] {
  const tests: TestView[] = [];
  for (const feature of node.features.values()) tests.push(...feature.tests);
  for (const dir of node.dirs.values()) tests.push(...collectTests(dir));
  return tests;
}

function collectFeatureUris(node: DirectoryNodeData): string[] {
  const uris: string[] = [];
  for (const entry of sortedEntries(node)) {
    if (entry.kind === "feature") uris.push(entry.feature.uri);
    else uris.push(...collectFeatureUris(entry.dir));
  }
  return uris;
}

function FeatureNode({
  feature,
  run,
  controls,
  running,
}: {
  feature: FeatureGroup;
  run: RunState;
  controls?: RunControls;
  running: boolean;
}) {
  const [open, setOpen] = useAutoOpen(
    feature.tests.some((test) => testIsRunning(testKey(test), run)),
  );
  const tests = feature.tests.slice().sort((a, b) =>
    a.line - b.line || a.name.localeCompare(b.name)
  );
  return (
    <Tree
      label={
        <span className="node-label" id={`feature-row-${feature.uri}`}>
          <span className="node-line">
            <StatusIcon state={aggregateStatus(feature.tests, run)} />
            {feature.name}
            <span className="uri">{feature.uri}</span>
            <RunButton
              label={`Run ${feature.name}`}
              disabled={running}
              onClick={() => controls?.run({ paths: [feature.uri] })}
            />
            <OpenButton
              label={`Open feature file ${feature.uri}`}
              onClick={() => controls?.openFile(feature.uri)}
            >
              ↗
            </OpenButton>
          </span>
        </span>
      }
      open={open}
      onUpdate={setOpen}
      hover
    >
      {tests.map((test) => {
        const key = testKey(test);
        return (
          <TestNode
            key={key}
            test={test}
            state={run.tests[key]}
            controls={controls}
            running={running}
          />
        );
      })}
    </Tree>
  );
}

function directoryHasRunningTest(node: DirectoryNodeData, run: RunState): boolean {
  for (const feature of node.features.values()) {
    if (feature.tests.some((test) => testIsRunning(testKey(test), run))) return true;
  }
  for (const dir of node.dirs.values()) {
    if (directoryHasRunningTest(dir, run)) return true;
  }
  return false;
}

function DirectoryNode({
  node,
  run,
  controls,
  running,
}: {
  node: DirectoryNodeData;
  run: RunState;
  controls?: RunControls;
  running: boolean;
}) {
  const entries = sortedEntries(node);
  const uris = collectFeatureUris(node);
  const [open, setOpen] = useAutoOpen(directoryHasRunningTest(node, run));

  return (
    <Tree
      label={
        <span className="node-label">
          <span className="node-line">
            <StatusIcon state={aggregateStatus(collectTests(node), run)} />
            {node.name}
            <span className="uri">{node.path}</span>
            <RunButton
              label={`Run ${node.path}`}
              disabled={running}
              onClick={() => controls?.run({ paths: uris })}
            />
          </span>
        </span>
      }
      open={open}
      onUpdate={setOpen}
      hover
    >
      {entries.map((entry) =>
        entry.kind === "directory"
          ? (
            <DirectoryNode
              key={entry.key}
              node={entry.dir}
              run={run}
              controls={controls}
              running={running}
            />
          )
          : (
            <FeatureNode
              key={entry.key}
              feature={entry.feature}
              run={run}
              controls={controls}
              running={running}
            />
          )
      )}
    </Tree>
  );
}

/** All tests as a tree grouped by directory and feature file. */
export function TestList({
  tests: initialTests,
  testStore,
  store,
  settingsStore,
  controls,
}: {
  tests: TestView[];
  testStore?: TestStore;
  store?: RunStore;
  settingsStore?: SettingsStore;
  controls?: RunControls;
}) {
  const run = useRunState(store);
  useEffect(() => {
    if (run.saveResults !== undefined) settingsStore?.setSettings({saveResults: run.saveResults});
  }, [run.saveResults, settingsStore]);
  const tests = useTests(initialTests, testStore);
  if (tests.length === 0) {
    return (
      <>
        <h1>Tests (0)</h1>
        <p>No tests found.</p>
      </>
    );
  }
  const running = run.status === "running";
  const forest = buildForest(tests);
  const entries = sortedEntries(forest);
  const forestRef = useRef<HTMLDivElement>(null);
  const [scrolledDown, setScrolledDown] = useState(false);

  /** Scroll to the first failed step (or its scenario), flashing the row. */
  const jumpToError = () => {
    const isFailed = (s?: string) =>
      s === "failed" || s === "undefined" || s === "ambiguous" || s === "unknown";
    let stepId: string | undefined;
    let testId: string | undefined;
    let featureUri: string | undefined;
    for (const test of tests) {
      const key = testKey(test);
      const state = run.tests[key];
      if (!state || !isFailed(state.status)) continue;
      testId = `test-row-${key}`;
      featureUri = test.uri;
      const stepIndex = Object.entries(state.steps ?? {})
        .find(([, step]) => isFailed(step.status))?.[0];
      if (stepIndex !== undefined) stepId = `step-row-${key}-${stepIndex}`;
      break;
    }
    if (!testId) return;
    const flash = (el: HTMLElement) => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      el.classList.add("row-flash");
      setTimeout(() => el.classList.remove("row-flash"), 1600);
    };
    // The error message itself is the target, not the step/scenario row.
    const errorTarget = () => {
      const stepEl = stepId ? document.getElementById(stepId) : null;
      return (stepEl?.querySelector(".error-message") as HTMLElement | null) ?? stepEl ??
        document.getElementById(testId);
    };
    const target = errorTarget();
    if (target) return flash(target);
    // Collapsed feature: expand it, then retry once it renders.
    const featureEl = featureUri ? document.getElementById(`feature-row-${featureUri}`) : null;
    (featureEl?.closest(".tree-label") as HTMLElement | null)?.click();
    requestAnimationFrame(() => {
      const el = errorTarget();
      if (el) flash(el);
    });
  };

  return (
    <>
      <h1>Tests ({tests.length})</h1>
      <RunToolbar run={run} controls={controls} settingsStore={settingsStore} onJumpToError={jumpToError} />
      <div className={running ? "forest-wrap is-running" : "forest-wrap"}>
        {scrolledDown && (
          <button
            type="button"
            className="scroll-top-button"
            onClick={() => {
              const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              forestRef.current?.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
            }}
          >
            scroll to top
          </button>
        )}
        <div
          className="forest"
          ref={forestRef}
          onScroll={(event) => setScrolledDown(event.currentTarget.scrollTop > 0)}
        >
          {entries.map((entry) =>
            entry.kind === "directory"
              ? (
                <DirectoryNode
                  key={entry.key}
                  node={entry.dir}
                  run={run}
                  controls={controls}
                  running={running}
                />
              )
              : (
                <FeatureNode
                  key={entry.key}
                  feature={entry.feature}
                  run={run}
                  controls={controls}
                  running={running}
                />
              )
          )}
        </div>
      </div>
    </>
  );
}
