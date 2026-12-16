#!/usr/bin/env -S deno run -A
/**
 * pepperoni --language <javascript|ruby|go> [--root dir]
 *
 * Opens the Pepperoni desktop window listing the project's tests.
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

const page = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Pepperoni</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; }
  ul { list-style: none; padding: 0; }
  li { padding: 0.35rem 0; border-bottom: 1px solid #eee; }
  .where { color: #666; font-size: 0.85em; margin-left: 0.75rem; }
</style>
</head>
<body>
<h1>Tests</h1>
<ul id="tests">Loading...</ul>
<script>
fetch("/api/tests").then((r) => r.json()).then((tests) => {
  document.querySelector("h1").textContent = "Tests (" + tests.length + ")";
  const list = document.getElementById("tests");
  list.innerHTML = "";
  for (const t of tests) {
    const li = document.createElement("li");
    li.textContent = t.name;
    const where = document.createElement("span");
    where.className = "where";
    where.textContent = t.uri + ":" + t.line;
    li.appendChild(where);
    list.appendChild(li);
  }
});
</script>
</body>
</html>`;

Deno.serve(
  { hostname: "127.0.0.1", port: Number(Deno.env.get("PORT") ?? "8787") },
  async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/tests") {
      const envelopes = await runner.list(selection);
      const tests = envelopes.flatMap((e) =>
        e.pickle
          ? [{ name: e.pickle.name, uri: e.pickle.uri, line: e.pickle.location?.line ?? 0 }]
          : [],
      );
      return Response.json(tests);
    }
    return new Response(page, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
);
