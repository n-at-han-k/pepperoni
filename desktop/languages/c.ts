import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["Makefile", "CMakeLists.txt", "meson.build"];
const FEATURE_DIRS = ["features", "tests", "test"];

/** C projects. */
export const c: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the C test runner (e.g. `make test`) and translate its
    // output into Cucumber Messages envelopes.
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
