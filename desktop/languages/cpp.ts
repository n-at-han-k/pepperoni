import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { aggregateRuntime, aggregateSteps, collectCommand, messageFrom } from "./support/aggregate_runtime.ts";

const CONFIG_FILES = ["CMakeLists.txt", "Makefile", "meson.build"];
const FEATURE_DIRS = ["features", "tests", "test"];

/** C++ projects. */
export const cpp: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  // Configure and build with CMake, then run the built `runner` binary
  // over the submitted feature files and translate its aggregate result.
  runtime: (root, signal) =>
    aggregateRuntime(
      async (files) => {
        const configure = await collectCommand(root, signal, "cmake", ["-S", ".", "-B", "build"]);
        if (!configure.success) return configure;
        const build = await collectCommand(root, signal, "cmake", ["--build", "build"]);
        if (!build.success) return build;
        return collectCommand(root, signal, "./build/runner", files);
      },
      (source, result) => aggregateSteps(source, result, messageFrom(result.output, "failed")),
    ),
};
