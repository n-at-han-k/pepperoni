import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { aggregateRuntime, aggregateSteps, collectCommand, messageFrom } from "./support/aggregate_runtime.ts";

const CONFIG_FILES = ["cpanfile", "Makefile.PL", "Build.PL"];
const FEATURE_DIRS = ["features", "t"];

/** Perl / Test::BDD::Cucumber projects. */
export const perl: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  // Run Test::BDD::Cucumber's `pherkin` over the submitted feature files
  // (dependencies installed into ./local by the project setup) and
  // translate its aggregate result.
  runtime: (root, signal) =>
    aggregateRuntime(
      (files) =>
        collectCommand(root, signal, "sh", [
          "-c",
          `export PATH="$PWD/local/bin:$PATH" PERL5LIB="$PWD/local/lib/perl5\${PERL5LIB:+:$PERL5LIB}"; exec pherkin ${
            files.map((f) => `'${f.replaceAll("'", "'\\''")}'`).join(" ")
          }`,
        ]),
      (source, result) =>
        aggregateSteps(source, result, messageFrom(result.output, "not implemented")),
    ),
};
