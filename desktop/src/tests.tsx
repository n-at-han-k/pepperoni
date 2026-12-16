import { useSyncExternalStore } from "react";
import { Tree } from "./components/tree.tsx";
import {
  EMPTY_RUN_STATE,
  testKey,
  type RunState,
  type StepState,
  type TestState,
} from "./run_state.ts";
import type { RunStore } from "./run_store.ts";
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

function StatusBadge({ state }: { state?: StepState | TestState }) {
  if (!state) return null;
  const details = [
    state.durationMs != null ? `${state.durationMs}ms` : undefined,
    state.message,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <span
        className={`status status-${state.status}`}
        title={details || undefined}
        aria-label={`Status: ${state.status}`}
      >
        {state.status}
      </span>
      {state.message && <span className="message">{state.message}</span>}
    </>
  );
}

/** One step: keyword, text, and an optional doc string or data table. */
function StepLabel({ step, state }: { step: StepView; state?: StepState }) {
  return (
    <>
      <span className="kw">{step.keyword}</span>
      {step.text}
      <StatusBadge state={state} />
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
    </>
  );
}

/** A single scenario / example, expanding into its steps. */
function TestNode({ test, state }: { test: TestView; state?: TestState }) {
  const label = (
    <>
      {test.name}
      <span className="line">:{test.line}</span>
      {test.tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
      <StatusBadge state={state} />
    </>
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
export function TestList({ tests, store }: { tests: TestView[]; store?: RunStore }) {
  const run = useRunState(store);
  if (tests.length === 0) return <p>No tests found.</p>;

  const byUri = new Map<string, TestView[]>();
  for (const test of tests) {
    const group = byUri.get(test.uri) ?? [];
    group.push(test);
    byUri.set(test.uri, group);
  }

  return (
    <Tree label={`Tests (${tests.length})`} open hover>
      {[...byUri].map(([uri, group]) => (
        <Tree
          key={uri}
          label={
            <>
              {group[0].feature}
              <span className="uri">{uri}</span>
            </>
          }
          open
          hover
        >
          {group.map((test) => {
            const key = testKey(test);
            return <TestNode key={key} test={test} state={run.tests[key]} />;
          })}
        </Tree>
      ))}
    </Tree>
  );
}
