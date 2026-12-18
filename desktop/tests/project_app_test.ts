/**
 * Watcher refresh: the cucumber config's paths/require may point outside the
 * project root (e.g. root=web/, features+steps in a sibling cucumber/ dir).
 * Editing such a feature must refresh the test catalogue.
 */
import {assert, assertEquals} from "jsr:@std/assert";
import path from "node:path";
import {javascript} from "../languages/javascript.ts";
import {ProjectApp} from "../src/project_app.ts";

async function write(file: string, contents: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), {recursive: true});
  await Deno.writeTextFile(file, contents);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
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

Deno.test("listTests carries feature/scenario keywords for highlighting", async () => {
  // Inside the repo so the JS runner's `npx cucumber-js` resolves locally.
  const base = await Deno.makeTempDir({prefix: "pepperoni-kw-", dir: import.meta.dirname!});
  let app: ProjectApp | undefined;
  try {
    await write(
      path.join(base, "cucumber.json"),
      JSON.stringify({default: {paths: ["features/**/*.feature"]}}),
    );
    await write(
      path.join(base, "features", "a.feature"),
      [
        "Feature: A",
        "",
        "  Scenario: one",
        "    Given a step",
        "",
        "  Scenario Outline: many",
        "    Given <n> things",
        "",
        "    Examples:",
        "      | n |",
        "      | 2 |",
        "      | 3 |",
        "",
      ].join("\n"),
    );

    app = await ProjectApp.open("javascript", javascript, base, {});
    const headingOf = (test: {keyword?: string}) =>
      test.keyword?.trim().replace(/:$/, "");
    assertEquals(app.currentTests.map((t) => headingOf(t)), [
      "Scenario",
      "Scenario Outline",
      "Scenario Outline",
    ]);
    assertEquals(
      app.currentTests.map((t) => t.featureKeyword?.trim().replace(/:$/, "")),
      ["Feature", "Feature", "Feature"],
    );
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});

Deno.test("openFile opens a feature outside the root in the editor", async () => {
  const base = await Deno.makeTempDir({prefix: "pepperoni-open-"});
  const root = path.join(base, "web");
  const feature = path.join(base, "cucumber", "features", "a.feature");
  const record = path.join(base, "editor-args.txt");
  const bindir = path.join(base, "bin");
  const editor = path.join(bindir, "xdg-open");
  const oldPath = Deno.env.get("PATH");
  let app: ProjectApp | undefined;
  try {
    await write(
      path.join(root, "cucumber.json"),
      JSON.stringify({default: {paths: ["../cucumber/features/**/*.feature"]}}),
    );
    await write(feature, "Feature: A\n\n  Scenario: one\n    Given a step\n");
    await write(editor, `#!/bin/sh\necho "$@" > "${record}"\n`);
    await Deno.chmod(editor, 0o755);
    Deno.env.set("PATH", `${bindir}:${oldPath ?? ""}`);

    app = await ProjectApp.open("javascript", javascript, root, {});
    const result = await app.openFile("../cucumber/features/a.feature", 3);
    assertEquals(result, {ok: true});
    await waitFor(() => {
      try {
        return Deno.readTextFileSync(record).includes(feature);
      } catch {
        return false;
      }
    });
  } finally {
    if (oldPath === undefined) Deno.env.delete("PATH");
    else Deno.env.set("PATH", oldPath);
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});

// The persistence toggle API under test (added with the feature).
type SaveResultsApp = ProjectApp & { setSaveResults(enabled: boolean): void };
const setSaveResults = (app: ProjectApp, enabled: boolean) =>
  (app as SaveResultsApp).setSaveResults(enabled);

async function saveResultsProject() {
  // Inside the repo so the JS runner's `npx cucumber-js` resolves locally.
  const base = await Deno.makeTempDir({prefix: "pepperoni-save-", dir: import.meta.dirname!});
  const root = path.join(base, "web");
  const feature = path.join(base, "cucumber", "features", "a.feature");
  const resultsPath = path.join(root, ".pepperoni-results.json");
  await write(
    path.join(root, "cucumber.json"),
    JSON.stringify({default: {paths: ["../cucumber/features/**/*.feature"]}}),
  );
  await write(feature, "Feature: A\n\n  Scenario: one\n    Given a step\n");
  return {base, root, feature, resultsPath};
}

const fileExists = async (file: string) => {
  try {
    await Deno.stat(file);
    return true;
  } catch {
    return false;
  }
};

Deno.test("startup preloads saved results when the results file exists", async () => {
  const {base, root, resultsPath} = await saveResultsProject();
  let app: ProjectApp | undefined;
  try {
    const key = "../cucumber/features/a.feature:3";
    await write(
      resultsPath,
      JSON.stringify({tests: {[key]: {status: "passed", durationMs: 7, steps: {}}}, runKeys: [key]}),
    );

    app = await ProjectApp.open("javascript", javascript, root, {});
    assertEquals(app.state.tests[key]?.status, "passed");
    assertEquals((app.state as {saveResults?: boolean}).saveResults, true);
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});

Deno.test("checking save results dumps current results immediately", async () => {
  const {base, root, resultsPath} = await saveResultsProject();
  let app: ProjectApp | undefined;
  try {
    app = await ProjectApp.open("javascript", javascript, root, {});
    setSaveResults(app, true);
    await waitFor(async () => await fileExists(resultsPath));
    const saved = JSON.parse(await Deno.readTextFile(resultsPath));
    assert("tests" in saved);
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});

Deno.test("enabled save dumps on every store update", async () => {
  const {base, root, resultsPath} = await saveResultsProject();
  let app: ProjectApp | undefined;
  try {
    const key = "../cucumber/features/a.feature:3";
    await write(
      resultsPath,
      JSON.stringify({tests: {[key]: {status: "passed", durationMs: 7, steps: {}}}, runKeys: [key]}),
    );

    app = await ProjectApp.open("javascript", javascript, root, {});
    setSaveResults(app, true);
    await waitFor(async () => {
      if (!(await fileExists(resultsPath))) return false;
      const saved = JSON.parse(await Deno.readTextFile(resultsPath));
      return saved.tests?.[key]?.status === "passed";
    });

    // A store update (here: syncTests clearing the entry) rewrites the file.
    app.runController.syncTests([key], [key]);
    await waitFor(async () => {
      const saved = JSON.parse(await Deno.readTextFile(resultsPath));
      return Object.keys(saved.tests ?? {}).length === 0;
    });
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});

Deno.test("unchecking save results deletes the results file", async () => {
  const {base, root, resultsPath} = await saveResultsProject();
  let app: ProjectApp | undefined;
  try {
    app = await ProjectApp.open("javascript", javascript, root, {});
    setSaveResults(app, true);
    await waitFor(async () => await fileExists(resultsPath));

    setSaveResults(app, false);
    await waitFor(async () => !(await fileExists(resultsPath)));
    assertEquals((app.state as {saveResults?: boolean}).saveResults, false);
  } finally {
    app?.close();
    await Deno.remove(base, {recursive: true}).catch(() => {});
  }
});
