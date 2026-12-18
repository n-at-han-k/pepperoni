/**
 * Selection contract: submitting one scenario must execute only that
 * scenario in the child runner. This spawns the project's real
 * cucumber-js, so it lives with the integration tests, not in tests/
 * (which flake checks run and must not require Node).
 */
import { assertEquals } from "jsr:@std/assert";
import path from "node:path";
import type { Envelope } from "@cucumber/messages";
import { javascript } from "../languages/javascript.ts";
import { Runner } from "../runner.ts";

const posix = Deno.build.os !== "windows";

async function write(file: string, contents: string): Promise<void> {
  await Deno.mkdir(path.dirname(file), { recursive: true });
  await Deno.writeTextFile(file, contents);
}

Deno.test({
  name: "javascript: running one selected scenario does not execute unselected features",
  ignore: !posix,
  async fn() {
    // Inside the repo so the real cucumber-js in desktop/node_modules can
    // be reused instead of downloading anything.
    const base = await Deno.makeTempDir({ prefix: "pepperoni-js-selection-", dir: import.meta.dirname! });
    const root = path.join(base, "project");
    const marker = path.join(base, "executed.txt");
    try {
      const desktopRoot = path.join(import.meta.dirname!, "..");
      await Deno.mkdir(path.join(root, "node_modules", ".bin"), { recursive: true });
      await Deno.mkdir(path.join(root, "node_modules", "@cucumber"), { recursive: true });
      await Deno.symlink(
        path.join(desktopRoot, "node_modules", "@cucumber", "cucumber"),
        path.join(root, "node_modules", "@cucumber", "cucumber"),
      );
      await Deno.symlink(
        "../@cucumber/cucumber/bin/cucumber.js",
        path.join(root, "node_modules", ".bin", "cucumber-js"),
      );

      // The config paths glob covers every feature in the project, exactly
      // like a real project's cucumber.json.
      await write(
        path.join(root, "cucumber.json"),
        JSON.stringify({ default: { paths: ["features/**/*.feature"] } }),
      );
      await write(
        path.join(root, "features", "selected.feature"),
        'Feature: Selected\n\n  Scenario: the selected scenario\n    Given "selected" runs\n\n  Scenario: a sibling in the same file\n    Given "sibling" runs\n',
      );
      await write(
        path.join(root, "features", "other.feature"),
        'Feature: Other\n\n  Scenario: an unselected scenario in another file\n    Given "other" runs\n',
      );
      await write(
        path.join(root, "features", "step_definitions", "steps.js"),
        `const fs = require("node:fs");
const { Given } = require("@cucumber/cucumber");
Given("{string} runs", (name) => fs.appendFileSync(${JSON.stringify(marker)}, name + "\\n"));
`,
      );

      const runner = await Runner.open(javascript, root);

      // Control: the catalogue really contains all three scenarios, so a
      // marker assertion cannot pass vacuously on a broken project.
      const catalogued = (await runner.list()).flatMap((e) => e.pickle ? [e.pickle] : []);
      assertEquals(catalogued.map((p) => p.name).sort(), [
        "a sibling in the same file",
        "an unselected scenario in another file",
        "the selected scenario",
      ]);

      // The ▶ button on one test in the UI sends exactly this selection.
      const envelopes: Envelope[] = [];
      const result = await runner.start(
        { paths: ["features/selected.feature:3"] },
        (envelope) => envelopes.push(envelope),
      );
      assertEquals(result.success, true, "the selected scenario should pass");

      // Envelopes cannot prove what ran: messages_runtime drops test cases
      // outside the selection, so the run looks single-test even when the
      // child executed more. Only the step definitions know the truth, so
      // they record every scenario they actually execute.
      const executed = (await Deno.readTextFile(marker)).split("\n").filter(Boolean);
      assertEquals(
        executed,
        ["selected"],
        "only the clicked scenario should execute, got: " + executed.join(", "),
      );
    } finally {
      await Deno.remove(base, { recursive: true }).catch(() => {});
    }
  },
});
