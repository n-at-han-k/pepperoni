#!/usr/bin/env -S deno run -A
/**
 * pepperoni --language <javascript|ruby|go> [--root dir] [--list]
 *           [--name regex]... [--tags expr] [file.feature[:line]]...
 *
 * --list prints the tests; otherwise runs them and writes every Cucumber
 * Message to stdout as NDJSON. Ctrl-C stops the run.
 */
import { parseArgs } from "node:util";
import path from "node:path";
import { languages } from "./languages/index.ts";
import { Runner } from "./runner.ts";

const { values: args, positionals } = parseArgs({
  args: Deno.args,
  allowPositionals: true,
  options: {
    language: { type: "string" },
    root: { type: "string" },
    name: { type: "string", multiple: true },
    tags: { type: "string" },
    list: { type: "boolean" },
  },
});

const language = languages[args.language ?? ""];
if (!language) {
  console.error(`--language must be one of: ${Object.keys(languages).join(", ")}`);
  Deno.exit(2);
}

const runner = await Runner.open(language, path.resolve(args.root ?? "."));
const selection = {
  paths: positionals,
  names: args.name,
  tags: args.tags,
};

if (args.list) {
  const { plan, errors } = await runner.list(selection);
  for (const { uri, location, name } of plan) console.log(`${uri}:${location.line}\t${name}`);
  for (const { message } of errors) console.error(message);
  Deno.exit(errors.length ? 1 : 0);
}

Deno.addSignalListener("SIGINT", () => runner.stop());
const { success } = await runner.start(selection, (envelope) => {
  console.log(JSON.stringify(envelope));
});
Deno.exit(success ? 0 : 1);
