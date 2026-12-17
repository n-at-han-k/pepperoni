import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["Cargo.toml"];
const FEATURE_DIRS = ["features", "tests"];

/** Rust / cucumber-rs projects. */
export const rust: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run `cargo test` with the cucumber-rs runner and translate its
    // output into Cucumber Messages envelopes.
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
