import { Layout } from "./layout.tsx";
import { TestList } from "./tests.tsx";
import type { TestView } from "./types.ts";

/** The full tests page: server-rendered tree plus the data and bundle for hydration. */
export function Page({ tests }: { tests: TestView[] }) {
  return (
    <Layout title="Pepperoni">
      <h1>Tests ({tests.length})</h1>
      <div id="tree">
        <TestList tests={tests} />
      </div>
      <script
        id="test-data"
        type="application/json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(tests).replace(/</g, "\\u003c") }}
      />
      <script type="module" src="/client.js" />
    </Layout>
  );
}
