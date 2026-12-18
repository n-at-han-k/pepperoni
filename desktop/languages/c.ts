import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { aggregateRuntime, aggregateSteps, collectCommand, messageFrom } from "./support/aggregate_runtime.ts";

const CONFIG_FILES = ["Makefile", "CMakeLists.txt", "meson.build"];
const FEATURE_DIRS = ["features", "tests", "test"];

/** C projects. */
export const c: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  // There is no standard C cucumber runner protocol; run the project's
  // test target (`make test`) and translate its aggregate result.
  runtime: (root, signal) =>
    aggregateRuntime(
      () => collectCommand(root, signal, "make", ["test"]),
      (source, result) => aggregateSteps(source, result, messageFrom(result.output, "failed")),
    ),
};
