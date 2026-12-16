#!/usr/bin/env -S deno run --allow-read --allow-env --allow-net

import path from "node:path";
import { loadTests } from "./src/loader.ts";

async function findRoot(start: string): Promise<string> {
  let current = start;
  while (true) {
    try {
      await Deno.stat(path.join(current, "cucumber", "features"));
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return start;
      current = parent;
    }
  }
}

const root = await findRoot(Deno.args[0] ? path.resolve(Deno.args[0]) : Deno.cwd());
const suite = await loadTests(root);

const page = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Pepperoni</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem; }
.feature { margin-bottom: 2rem; }
.scenario { margin: 1rem 0 1rem 1rem; }
.step { margin-left: 1rem; font-family: monospace; }
.tag { color: #666; margin-right: .5rem; }
.error { color: #b00; }
</style>
</head>
<body>
<h1>Tests</h1>
<div id="app">Loading...</div>
<script>
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function renderStep(step) {
  const row = el("div", "step");
  row.textContent = step.keyword + step.text;
  return row;
}
function renderScenario(scenario) {
  const box = el("div", "scenario");
  const title = el("div", "scenario-name", scenario.keyword + ": " + scenario.name);
  box.appendChild(title);
  for (const tag of scenario.tags || []) box.appendChild(el("span", "tag", tag.name));
  for (const step of scenario.steps) box.appendChild(renderStep(step));
  return box;
}
function renderChildren(children) {
  const box = el("div");
  for (const child of children) {
    if (child.scenario) box.appendChild(renderScenario(child.scenario));
    if (child.background) {
      const background = el("div", "scenario");
      background.appendChild(el("div", "scenario-name", child.background.keyword + ": " + child.background.name));
      for (const step of child.background.steps) background.appendChild(renderStep(step));
      box.appendChild(background);
    }
    if (child.rule) {
      box.appendChild(el("h3", "", child.rule.keyword + ": " + child.rule.name));
      box.appendChild(renderChildren(child.rule.children));
    }
  }
  return box;
}
fetch("/api/tests").then((response) => response.json()).then((suite) => {
  const app = document.getElementById("app");
  app.textContent = "";
  if (suite.features.length === 0) app.textContent = "No features found in " + suite.root;
  for (const loaded of suite.features) {
    const section = el("section", "feature");
    if (loaded.gherkinDocument && loaded.gherkinDocument.feature) {
      const feature = loaded.gherkinDocument.feature;
      section.appendChild(el("h2", "", feature.keyword + ": " + feature.name));
      if (feature.description) section.appendChild(el("pre", "", feature.description));
      section.appendChild(renderChildren(feature.children));
    }
    for (const error of loaded.parseErrors) {
      section.appendChild(el("div", "error", error.message));
    }
    app.appendChild(section);
  }
});
</script>
</body>
</html>`;

Deno.serve(
  { hostname: "127.0.0.1", port: Number(Deno.env.get("PORT") ?? "8787") },
  (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/tests") {
      return Response.json(suite);
    }
    return new Response(page, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
);
