import type { StepView, TestView } from "./types.ts";

/** One step: keyword, text, and an optional doc string or data table. */
function Step({ step }: { step: StepView }) {
  return (
    <li>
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
    </li>
  );
}

/** A single scenario / example: name, location, tags and its steps. */
function Test({ test }: { test: TestView }) {
  return (
    <div className="test">
      <div className="name">
        {test.name}
        <span className="line">:{test.line}</span>
        {test.tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
      </div>
      <ol className="steps">
        {test.steps.map((step, i) => <Step key={i} step={step} />)}
      </ol>
    </div>
  );
}

/** All tests grouped by the feature file they come from. */
export function TestList({ tests }: { tests: TestView[] }) {
  if (tests.length === 0) return <p>No tests found.</p>;

  const byUri = new Map<string, TestView[]>();
  for (const test of tests) {
    const group = byUri.get(test.uri) ?? [];
    group.push(test);
    byUri.set(test.uri, group);
  }

  return (
    <>
      {[...byUri].map(([uri, group]) => (
        <section key={uri}>
          <h2>
            {group[0].feature}
            <span className="uri">{uri}</span>
          </h2>
          {group.map((test) => <Test key={`${test.uri}:${test.line}`} test={test} />)}
        </section>
      ))}
    </>
  );
}
