import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = [
  "cucumber.properties",
  "junit-platform.properties",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
];

const FEATURE_DIRS = ["src/test/resources/features", "src/test/resources", "features"];

/** Java / Cucumber-JVM projects. */
export const java: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run the Cucumber-JVM test runner (Maven/Gradle/JUnit) and translate
    // its message output into Cucumber Messages envelopes.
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
