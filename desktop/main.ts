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
  const envelopes = await runner.list(selection);
  for (const e of envelopes) {
    if (e.pickle) {
      console.log(`${e.pickle.uri}:${e.pickle.location?.line ?? 0}\t${e.pickle.name}`);
    } else if (e.parseError) {
      const uri = e.parseError.source.uri ?? "";
      const line = e.parseError.source.location?.line;
      const loc = line ? `${uri}:${line}` : uri;
      console.error(`${loc}: ${e.parseError.message}`);
    }
  }
  Deno.exit(envelopes.some((e) => e.parseError) ? 1 : 0);
}

const onSignal = () => runner.stop();
Deno.addSignalListener("SIGINT", onSignal);
try {
  Deno.addSignalListener("SIGTERM", onSignal);
} catch {
  // SIGTERM not supported on this platform
}
const { success } = await runner.start(selection, (envelope) => {
  console.log(JSON.stringify(envelope));
});
Deno.exit(success ? 0 : 1);
