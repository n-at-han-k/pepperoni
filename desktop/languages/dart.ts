import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["pubspec.yaml"];
const FEATURE_DIRS = ["features", "test"];

/** Dart / Gherkin projects. */
export const dart: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the Dart test runner (e.g. `dart pub get` and `dart run`)
    // and translate its output into Cucumber Messages envelopes.
    async create() {
      return {
        async run() {
          // TODO: scaffolded runtime
          return { success: false };
        },
      };
    },
  }),
};
