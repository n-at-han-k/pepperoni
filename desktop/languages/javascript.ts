import { loadConfiguration } from "@cucumber/cucumber/api";
import path from "node:path";
import type { Language } from "./types.ts";
import { firstExisting } from "./support/config.ts";
import { messagesRuntime } from "./support/messages_runtime.ts";
import { locations } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

function cucumberJsCommand(root: string, args: string[]): { bin: string; args: string[] } {
  const local = path.join(root, "node_modules", ".bin", "cucumber-js");
  try {
    Deno.statSync(local);
    return { bin: local, args };
  } catch {
    return { bin: "npx", args: ["--no-install", "cucumber-js", ...args] };
  }
}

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
      { file: path.isAbsolute(configFile) ? path.relative(root, configFile) : configFile },
      { cwd: root },
    );
    return runConfiguration;
  },

  runtime: (root, signal) =>
    messagesRuntime(root, ({ sourcedPickles, options }) => {
      const command = cucumberJsCommand(root, [
        "--format",
        "message",
        ...runtimeArgs(options),
        ...locations(sourcedPickles),
      ]);
      return spawn(command.bin, command.args, root, signal);
    }),
};

function runtimeArgs(options: { dryRun?: boolean; failFast?: boolean; retry?: number; strict?: boolean }): string[] {
  const args: string[] = [];
  if (options.dryRun) args.push("--dry-run");
  if (options.failFast) args.push("--fail-fast");
  if (typeof options.retry === "number" && options.retry > 0) args.push("--retry", String(options.retry));
  if (options.strict === false) args.push("--no-strict");
  return args;
}