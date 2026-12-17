/**
 * Watcher refresh: the cucumber config's paths/require may point outside the
 * project root (e.g. root=web/, features+steps in a sibling cucumber/ dir).
 * Editing such a feature must refresh the test catalogue.
 */
import {assertEquals} from "jsr:@std/assert";
import path from "node:path";
import {javascript} from "../languages/javascript.ts";
import {ProjectApp} from "../src/project_app.ts";

async function write(file: string, contents: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), {recursive: true});
  await Deno.writeTextFile(file, contents);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(100);
  }
  throw new Error("timed out waiting for condition");
}

Deno.test("watcher refreshes catalogue when a feature outside the root changes", async () => {
  const base = await Deno.makeTempDir({prefix: "pepperoni-watch-"});
  const root = path.join(base, "web");
  const feature = path.join(base, "cucumber", "features", "a.feature");
  let app: ProjectApp | undefined;
  try {
    await write(
      path.join(root, "cucumber.json"),
      JSON.stringify({default: {paths: ["../cucumber/features/**/*.feature"]}}),
    );
    await write(
      feature,
      "Feature: A\n\n  Scenario: one\n    Given a step\n",
    );

    app = await ProjectApp.open("javascript", javascript, root, {});
    assertEquals(app.testsRevision, 1);
    assertEquals(app.currentTests.length, 1);

    // Control: a change inside the root refreshes the catalogue.
    await Deno.writeTextFile(path.join(root, "cucumber.json"), JSON.stringify({default: {paths: ["../cucumber/features/**/*.feature"], format: ["progress"]}}));
    await waitFor(() => app!.testsRevision > 1);

    // The bug: a feature outside the root changes; catalogue must follow.
    const before = app.testsRevision;
    await write(
      feature,
      "Feature: A\n\n  Scenario: one\n    Given a step\n\n  Scenario: two\n    Given a step\n",
    );
    await waitFor(() => app!.testsRevision > before && app!.currentTests.length === 2);
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});
