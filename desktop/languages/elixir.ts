import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { aggregateRuntime, aggregateSteps, collectCommand, messageFrom } from "./support/aggregate_runtime.ts";

const CONFIG_FILES = ["mix.exs"];
const FEATURE_DIRS = ["features", "test"];

/** Elixir / WhiteBread projects. */
export const elixir: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  // Run the project's WhiteBread suite and translate its aggregate result.
  runtime: (root, signal) =>
    aggregateRuntime(
      () => collectCommand(root, signal, "mix", ["white_bread.run"]),
      (source, result) =>
        aggregateSteps(source, result, messageFrom(result.output, "not implemented")),
    ),
};
