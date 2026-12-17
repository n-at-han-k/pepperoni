import { assert, assertEquals } from "jsr:@std/assert";
import path from "node:path";
import { languages } from "../languages/index.ts";
import { Runner } from "../runner.ts";
import { StepIndex } from "../src/step_index.ts";
import { DEMO_CASES } from "../scripts/demo_cases.ts";

const desktopRoot = path.resolve(import.meta.dirname!, "..");

for (const demo of DEMO_CASES) {
  const adapter = demo.adapter;
  if (!adapter) continue;

  Deno.test(`demo/${demo.language}: adapter lists scenarios and resolves definitions`, async () => {
    const root = path.join(desktopRoot, "demo", demo.language);
    const language = languages[demo.language];
    assert(language, `adapter ${demo.language} should be registered`);

    const configFile = await language.findConfig(root);
    assert(configFile, `${demo.language} config file should be found`);
    assertEquals(
      path.relative(root, configFile!),
      adapter.config,
      `${demo.language} should use ${adapter.config}`,
    );

    const runner = await Runner.open(language, root);
    assertEquals(
      runner.configuration.sources.paths,
      [...adapter.paths],
      `${demo.language} should load feature paths from its config`,
    );

    const envelopes = await runner.list();
    const pickles = envelopes.flatMap((envelope) => envelope.pickle ? [envelope.pickle] : []);
    assertEquals(
      pickles.length,
      adapter.scenarios,
      `${demo.language} should list ${adapter.scenarios} scenarios`,
    );

    const index = await StepIndex.open(root, demo.language);
    const seen = new Set<string>();
    for (const pickle of pickles) {
      for (const step of pickle.steps) {
        const expected = adapter.definitions[step.text];
        assert(expected, `${demo.language}: expected a definition for ${JSON.stringify(step.text)}`);
        const actual = index.find(step.text);
        assert(actual, `${demo.language}: ${JSON.stringify(step.text)} should resolve to a definition`);
        assertEquals(actual!.uri, expected.uri, `${demo.language}: definition uri for ${JSON.stringify(step.text)}`);
        assertEquals(actual!.line, expected.line, `${demo.language}: definition line for ${JSON.stringify(step.text)}`);
        seen.add(step.text);
      }
    }
    for (const text of Object.keys(adapter.definitions)) {
      assert(seen.has(text), `${demo.language}: expected step ${JSON.stringify(text)} in the feature files`);
    }
  });
}
