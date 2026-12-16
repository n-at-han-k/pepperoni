import { parse } from "yaml";
import path from "node:path";
import type { Language } from "./types.ts";
import { firstExisting, sourcesConfiguration } from "./support/config.ts";
import { messagesRuntime } from "./support/messages_runtime.ts";
import { locations } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

/** Flags in cucumber.yml profiles that take a value (so the value isn't a path). */
const VALUE_FLAGS = new Set([
  "-r", "--require", "-f", "--format", "-o", "--out", "-t", "--tags",
  "-n", "--name", "-e", "--exclude", "-p", "--profile", "-l", "--lines",
  "--i18n", "--retry", "--require-module", "--snippet-type",
]);

/** cucumber-ruby projects: runs `cucumber --format message` (via bundler when there's a Gemfile). */
export const ruby: Language = {
  findConfig: (root) =>
    firstExisting(root, [
      "cucumber.yml",
      "cucumber.yaml",
      ".config/cucumber.yml",
      "config/cucumber.yml",
    ]),

  // cucumber.yml profiles are CLI args; take the feature paths and tags from `default`.
  async loadConfiguration(root, configFile) {
    // profiles may contain ERB; strip it rather than evaluate it
    const yaml = (await Deno.readTextFile(configFile)).replace(/<%.*?%>/gs, "");
    const profiles = (parse(yaml) ?? {}) as Record<string, string>;
    const args = String(profiles.default ?? "").split(/\s+/).filter(Boolean);

    const paths: string[] = [];
    const tags: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-t" || arg === "--tags") tags.push(`(${args[++i]})`);
      else if (VALUE_FLAGS.has(arg)) i++;
      else if (!arg.startsWith("-")) paths.push(arg);
    }
    return sourcesConfiguration(
      root,
      paths.length ? paths : ["features"],
      tags.join(" and "),
    );
  },

  runtime: (root, signal) =>
    messagesRuntime(root, ({ sourcedPickles }) => {
      const args = ["--format", "message", ...locations(sourcedPickles)];
      try {
        Deno.statSync(path.join(root, "Gemfile"));
        return spawn("bundle", ["exec", "cucumber", ...args], root, signal);
      } catch {
        return spawn("cucumber", args, root, signal);
      }
    }),
};
