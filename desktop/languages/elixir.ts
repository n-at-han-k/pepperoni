import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["mix.exs"];
const FEATURE_DIRS = ["features", "test"];

/** Elixir / WhiteBread projects. */
export const elixir: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the Elixir test runner (e.g. `mix white_bread.run`) and
    // translate its output into Cucumber Messages envelopes.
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
