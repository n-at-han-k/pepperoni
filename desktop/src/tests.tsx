import { Tree } from "./components/tree.tsx";
import type { StepView, TestView } from "./types.ts";

/** One step: keyword, text, and an optional doc string or data table. */
function StepLabel({ step }: { step: StepView }) {
  return (
    <>
      <span className="kw">{step.keyword}</span>
      {step.text}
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
function TestNode({ test }: { test: TestView }) {
  const label = (
    <>
      {test.name}
      <span className="line">:{test.line}</span>
      {test.tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
    </>
  );

  return (
    <Tree label={label} open hover>
      {test.steps.map((step, i) => (
        <Tree key={i} label={<StepLabel step={step} />} open={false} hover />
      ))}
    </Tree>
  );
}

/** All tests as a tree grouped by the feature file they come from. */
export function TestList({ tests }: { tests: TestView[] }) {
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
          {group.map((test) => <TestNode key={`${test.uri}:${test.line}`} test={test} />)}
        </Tree>
      ))}
    </Tree>
  );
}
