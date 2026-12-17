import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = [
  "cucumber.properties",
  "junit-platform.properties",
  "build.gradle.kts",
  "build.gradle",
  "pom.xml",
];

const FEATURE_DIRS = ["src/test/resources/features", "src/test/resources", "features"];

/** Kotlin / Cucumber-JVM projects. */
export const kotlin: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the Kotlin Cucumber-JVM test runner (Gradle/Maven) and
    // translate its message output into Cucumber Messages envelopes.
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
