import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { aggregateRuntime, aggregateSteps, collectCommand, messageFrom } from "./support/aggregate_runtime.ts";

const CONFIG_FILES = ["pubspec.yaml"];
const FEATURE_DIRS = ["features", "test"];

/** Dart / Gherkin projects. */
export const dart: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  // Run the project's gherkin runner (`dart run run.dart`, which carries
  // its own feature configuration) and translate its aggregate result.
  runtime: (root, signal) =>
    aggregateRuntime(
      () => collectCommand(root, signal, "dart", ["run", "run.dart"]),
      (source, result) =>
        aggregateSteps(source, result, messageFrom(result.output, "UnimplementedError")),
    ),
};
