import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = [
  "behave.ini",
  ".behaverc",
  "pyproject.toml",
  "setup.cfg",
  "tox.ini",
  "pytest.ini",
];
const FEATURE_DIRS = ["features", "tests", "test"];

/** Python / Behave / pytest-bdd projects. */
export const python: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run Behave/pytest-bdd and translate its output into Cucumber
    // Messages envelopes.
    async create() {
      return {
        async run() {
          // TODO
          return { success: false };
        },
      };
    },
  }),
};
