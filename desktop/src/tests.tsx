import { useSyncExternalStore } from "react";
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
import type { StepView, TestView } from "./types.ts";

const noopSubscribe = () => () => {};
const emptyRunState = () => EMPTY_RUN_STATE;

/** Subscribe to the RxJS-backed run store, with an idle snapshot for SSR. */
function useRunState(store?: RunStore): RunState {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : emptyRunState,
    emptyRunState,
  );
}

/** Subscribe to the live test list, falling back to the initial SSR data. */
function useTests(initial: TestView[], store?: TestStore): TestView[] {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : () => initial,
    () => initial,
  );
}

function StatusBadge({ state }: { state?: StepState | TestState }) {
  if (!state) return null;
  const details = [
    state.durationMs != null ? `${state.durationMs}ms` : undefined,
    state.message,
  ].filter(Boolean).join(" · ");

  return (
    <span
      className={`status status-${state.status}`}
      title={details || undefined}
      aria-label={`Status: ${state.status}`}
    >
      {state.status}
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

function RunToolbar({ run, controls }: { run: RunState; controls?: RunControls }) {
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
      <span className={`status status-${run.status}`}>{run.status}</span>
      {(passed > 0 || failed > 0) && (
        <span className="summary">
          {passed} passed{failed > 0 ? `, ${failed} failed` : ""}
        </span>
      )}
      {run.message && <span className="message">{run.message}</span>}
    </div>
  );
}

/** One step: keyword, text, and an optional doc string or data table. */
function StepLabel({ step, state }: { step: StepView; state?: StepState }) {
  return (
    <span className="node-label">
      <span className="node-line">
        <span className="kw">{step.keyword}</span>
        {step.text}
        <StatusBadge state={state} />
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
  const label = (
    <span className="node-label">
      <span className="node-line">
        <RunButton
          label={`Run ${test.name}`}
          disabled={running}
          onClick={() => controls?.run({ paths: [key] })}
        />
        {test.name}
        <span className="line">:{test.line}</span>
        {test.tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
        <StatusBadge state={state} />
      </span>
      <ErrorMessage message={state?.message} />
    </span>
  );

  return (
    <Tree label={label} open hover>
      {test.steps.map((step, i) => (
        <Tree
          key={i}
          label={<StepLabel step={step} state={state?.steps?.[i]} />}
          open={false}
          hover
        />
      ))}
    </Tree>
  );
}

/** All tests as a tree grouped by the feature file they come from. */
export function TestList({
  tests: initialTests,
  testStore,
  store,
  controls,
}: {
  tests: TestView[];
  testStore?: TestStore;
  store?: RunStore;
  controls?: RunControls;
}) {
  const run = useRunState(store);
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

  const byUri = new Map<string, TestView[]>();
  for (const test of tests) {
    const group = byUri.get(test.uri) ?? [];
    group.push(test);
    byUri.set(test.uri, group);
  }

  return (
    <>
      <h1>Tests ({tests.length})</h1>
      <RunToolbar run={run} controls={controls} />
      <Tree label={`Tests (${tests.length})`} open hover>
        {[...byUri].map(([uri, group]) => (
          <Tree
            key={uri}
            label={
              <>
                <RunButton
                  label={`Run ${group[0].feature}`}
                  disabled={running}
                  onClick={() => controls?.run({ paths: [uri] })}
                />
                {group[0].feature}
                <span className="uri">{uri}</span>
              </>
            }
            open
            hover
          >
            {group.map((test) => {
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
        ))}
      </Tree>
    </>
  );
}
