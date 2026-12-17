import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["cpanfile", "Makefile.PL", "Build.PL"];
const FEATURE_DIRS = ["features", "t"];

/** Perl / Test::BDD::Cucumber projects. */
export const perl: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the Perl test runner (e.g. `pherkin features`) and translate
    // its output into Cucumber Messages envelopes.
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
