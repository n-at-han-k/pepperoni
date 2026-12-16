#!/usr/bin/env -S deno run -A
/**
 * pepperoni --language <javascript|ruby|go> [--root dir]
 *
 * Opens the Pepperoni desktop window listing the project's tests.
 */
import { parseArgs } from "node:util";
import path from "node:path";
import type { Envelope, FeatureChild, GherkinDocument, RuleChild, Step } from "@cucumber/messages";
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

function collectKeywords(doc: GherkinDocument, keywords: Map<string, string>): void {
  const addSteps = (steps: readonly Step[]) => {
    for (const step of steps) keywords.set(step.id, step.keyword);
  };
  const walk = (children: readonly (FeatureChild | RuleChild)[]) => {
    for (const child of children) {
      if (child.background) addSteps(child.background.steps);
      if (child.scenario) addSteps(child.scenario.steps);
      if ("rule" in child && child.rule) walk(child.rule.children);
    }
  };
  if (doc.feature) walk(doc.feature.children);
}

async function listTests() {
  const envelopes: Envelope[] = await runner.list(selection);
  const docs = new Map<string, GherkinDocument>();
  const keywords = new Map<string, string>();
  for (const e of envelopes) {
    if (!e.gherkinDocument) continue;
    const uri = e.gherkinDocument.uri ?? "";
    docs.set(uri, e.gherkinDocument);
    collectKeywords(e.gherkinDocument, keywords);
  }
  return envelopes.flatMap((e) => {
    if (!e.pickle) return [];
    const pickle = e.pickle;
    const doc = docs.get(pickle.uri);
    return [{
      feature: doc?.feature?.name ?? "",
      uri: pickle.uri,
      line: pickle.location?.line ?? 0,
      name: pickle.name,
      tags: pickle.tags.map((t) => t.name),
      steps: pickle.steps.map((step) => ({
        keyword: step.astNodeIds.map((id) => keywords.get(id)).find(Boolean) ?? "",
        text: step.text,
        docString: step.argument?.docString?.content,
        rows: step.argument?.dataTable?.rows.map((r) => r.cells.map((c) => c.value)),
      })),
    }];
  });
}

const page = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Pepperoni</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; }
  h2 { margin-bottom: 0.25rem; }
  .uri { color: #666; font-size: 0.8em; margin-left: 0.5rem; font-weight: normal; }
  .test { margin: 0.75rem 0 1.25rem; }
  .name { font-weight: 600; }
  .line { color: #666; font-size: 0.85em; margin-left: 0.5rem; }
  .tag { background: #eef; border-radius: 3px; padding: 0 0.35rem; margin-left: 0.35rem; font-size: 0.8em; }
  .steps { margin: 0.3rem 0 0; padding-left: 1.5rem; }
  .steps li { padding: 0.1rem 0; }
  .kw { font-weight: 600; }
  pre { margin: 0.25rem 0; background: #f6f6f6; padding: 0.4rem 0.6rem; }
  table { border-collapse: collapse; margin: 0.25rem 0; }
  td, th { border: 1px solid #ccc; padding: 0.15rem 0.4rem; }
</style>
</head>
<body>
<h1>Tests</h1>
<div id="tests">Loading...</div>
<script>
fetch("/api/tests").then((r) => r.json()).then((tests) => {
  document.querySelector("h1").textContent = "Tests (" + tests.length + ")";
  const root = document.getElementById("tests");
  root.innerHTML = "";
  const features = new Map();
  for (const t of tests) {
    const key = t.uri;
    if (!features.has(key)) {
      const section = document.createElement("section");
      const h2 = document.createElement("h2");
      h2.textContent = t.feature;
      const uri = document.createElement("span");
      uri.className = "uri";
      uri.textContent = t.uri;
      h2.appendChild(uri);
      section.appendChild(h2);
      root.appendChild(section);
      features.set(key, section);
    }
    const section = features.get(key);
    const div = document.createElement("div");
    div.className = "test";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = t.name;
    const line = document.createElement("span");
    line.className = "line";
    line.textContent = ":" + t.line;
    name.appendChild(line);
    for (const tag of t.tags) {
      const tagEl = document.createElement("span");
      tagEl.className = "tag";
      tagEl.textContent = tag;
      name.appendChild(tagEl);
    }
    div.appendChild(name);
    const ol = document.createElement("ol");
    ol.className = "steps";
    for (const s of t.steps) {
      const li = document.createElement("li");
      const kw = document.createElement("span");
      kw.className = "kw";
      kw.textContent = s.keyword;
      li.appendChild(kw);
      li.appendChild(document.createTextNode(s.text));
      if (s.docString != null) {
        const pre = document.createElement("pre");
        pre.textContent = s.docString;
        li.appendChild(pre);
      }
      if (s.rows) {
        const table = document.createElement("table");
        for (const row of s.rows) {
          const tr = document.createElement("tr");
          for (const cell of row) {
            const td = document.createElement("td");
            td.textContent = cell;
            tr.appendChild(td);
          }
          table.appendChild(tr);
        }
        li.appendChild(table);
      }
      ol.appendChild(li);
    }
    div.appendChild(ol);
    section.appendChild(div);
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
      return Response.json(await listTests());
    }
    return new Response(page, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
);
