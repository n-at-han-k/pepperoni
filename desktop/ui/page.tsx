import { Layout } from "./layout.tsx";
import { TestList } from "./tests.tsx";
import type { TestView } from "./types.ts";

/** The full tests page, as a component tree. */
export function Page({ tests }: { tests: TestView[] }) {
  return (
    <Layout title="Pepperoni">
      <h1>Tests ({tests.length})</h1>
      <TestList tests={tests} />
    </Layout>
  );
}
