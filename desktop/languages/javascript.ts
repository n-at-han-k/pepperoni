import { loadConfiguration } from "@cucumber/cucumber/api";
import path from "node:path";
import type { Language } from "./types.ts";
import { firstExisting } from "./support/config.ts";
import { messagesRuntime } from "./support/messages_runtime.ts";
import { locations } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

/** cucumber-js projects: runs the project's own cucumber-js with `--format message`. */
export const javascript: Language = {
  findConfig: (root) =>
    firstExisting(root, [
      "cucumber.js",
      "cucumber.cjs",
      "cucumber.mjs",
      "cucumber.json",
      "cucumber.yaml",
      "cucumber.yml",
    ]),

  async loadConfiguration(root, configFile) {
    const { runConfiguration } = await loadConfiguration(
      { file: configFile },
      { cwd: root },
    );
    return runConfiguration;
  },

  runtime: (root, signal) =>
    messagesRuntime(root, ({ sourcedPickles }) => {
      const local = path.join(root, "node_modules", ".bin", "cucumber-js");
      const args = ["--format", "message", ...locations(sourcedPickles)];
      let bin = "npx";
      try {
        Deno.statSync(local);
        bin = local;
      } catch {
        args.unshift("--no-install", "cucumber-js");
      }
      return spawn(bin, args, root, signal);
    }),
};
