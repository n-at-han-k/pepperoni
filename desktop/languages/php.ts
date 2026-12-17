import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["behat.yml", "behat.yaml", "behat.yml.dist", "behat.yaml.dist"];
const FEATURE_DIRS = ["features"];

/** PHP / Behat projects. */
export const php: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run Behat and translate its output into Cucumber Messages envelopes.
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
