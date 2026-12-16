import { parse } from "yaml";
import path from "node:path";
import type { Language } from "./types.ts";
import { firstExisting, sourcesConfiguration } from "./support/config.ts";
import { collectStepDefinitions } from "./support/definition_messages.ts";
import { messagesRuntime } from "./support/messages_runtime.ts";
import { locations } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

/** Flags in cucumber.yml profiles that take a value (so the value isn't a path). */
const VALUE_FLAGS = new Set([
  "-r", "--require", "-f", "--format", "-o", "--out", "-t", "--tags",
  "-n", "--name", "-e", "--exclude", "-p", "--profile", "-l", "--lines",
  "--i18n", "--retry", "--require-module", "--snippet-type",
]);

/** Shell-like tokenization: splits on whitespace, respects single/double quotes. */
function shellwords(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        current += input[++i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else if (ch === "\\" && i + 1 < input.length) {
      current += input[++i];
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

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
    const profiles = (parse(yaml) ?? {}) as Record<string, unknown>;
    const raw = profiles.default ?? "";
    const args = Array.isArray(raw)
      ? raw.map((a) => String(a))
      : shellwords(String(raw));

    const paths: string[] = [];
    const tags: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-t" || arg === "--tags") {
        if (i + 1 < args.length) tags.push(`(${args[++i]})`);
      } else if (arg.startsWith("--tags=")) {
        tags.push(`(${arg.slice("--tags=".length)})`);
      } else if (arg.startsWith("-t") && arg.length > 2) {
        tags.push(`(${arg.slice(2)})`);
      } else if (VALUE_FLAGS.has(arg)) {
        i++;
      } else if (arg.startsWith("--") && arg.includes("=")) {
        // --flag=value form for other flags: ignore
      } else if (!arg.startsWith("-")) {
        paths.push(arg);
      }
    }
    return sourcesConfiguration(
      root,
      paths.length ? paths : ["features"],
      tags.join(" and "),
    );
  },

  runtime: (root, signal) =>
    messagesRuntime(root, ({ sourcedPickles, options }) => {
      const args = ["--format", "message", ...runtimeArgs(options), ...locations(sourcedPickles)];
      try {
        Deno.statSync(path.join(root, "Gemfile"));
        return spawn("bundle", ["exec", "cucumber", ...args], root, signal);
      } catch {
        return spawn("cucumber", args, root, signal);
      }
    }),

  async stepDefinitions(root, _configuration, queries) {
    if (queries.length === 0) return { files: [], locations: {} };
    const args = ["--format", "message", "--dry-run"];
    try {
      const signal = AbortSignal.timeout(20_000);
      let child;
      try {
        Deno.statSync(path.join(root, "Gemfile"));
        child = spawn("bundle", ["exec", "cucumber", ...args], root, signal);
      } catch {
        child = spawn("cucumber", args, root, signal);
      }
      return await collectStepDefinitions(root, child, queries);
    } catch {
      return { files: [], locations: {} };
    }
  },
};

function runtimeArgs(options: { dryRun?: boolean; failFast?: boolean; retry?: number; strict?: boolean }): string[] {
  const args: string[] = [];
  if (options.dryRun) args.push("--dry-run");
  if (options.failFast) args.push("--fail-fast");
  if (typeof options.retry === "number" && options.retry > 0) args.push("--retry", String(options.retry));
  if (options.strict === false) args.push("--no-strict");
  return args;
}