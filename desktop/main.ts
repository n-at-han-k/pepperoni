#!/usr/bin/env -S deno run -A
/**
 * pepperoni --language <javascript|ruby|go> [--root dir]
 *
 * Opens the Pepperoni desktop window listing the project's tests.
 */
import { parseArgs } from "node:util";
import path from "node:path";
import { debounceTime, Subject } from "rxjs";
import type { Envelope, FeatureChild, GherkinDocument, RuleChild, Step } from "@cucumber/messages";
import { languages } from "./languages/index.ts";
import { astLines } from "./languages/support/pickles.ts";
import {
  stepDefinitionQueryKey,
  type LanguageDefinitionFiles,
  type StepDefinitionQuery,
} from "./languages/types.ts";
import { Runner, type Selection } from "./runner.ts";
import type { TestView } from "./src/types.ts";
import { openInEditor } from "./src/open_editor.ts";
import { type ServerEvent, testKey } from "./src/run_state.ts";
import { RunController } from "./src/run_server.ts";
import { renderPage } from "./src/render.tsx";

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
const runController = new RunController(runner);
const serverEvents$ = new Subject<ServerEvent>();
runController.subscribe((event) => serverEvents$.next(event));

// The hydration client is bundled ahead of time (`deno task bundle`) and
// embedded in the desktop binary with `--include dist/client.js`.
const clientJs = await Deno.readTextFile(new URL("./dist/client.js", import.meta.url));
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

/** The project's tests, as view models for the page. */
async function listTests(): Promise<TestView[]> {
  const envelopes: Envelope[] = await runner.list(selection);
  const docs = new Map<string, GherkinDocument>();
  const keywords = new Map<string, string>();
  const stepLines = new Map<string, number>();
  for (const e of envelopes) {
    if (!e.gherkinDocument) continue;
    const uri = e.gherkinDocument.uri ?? "";
    docs.set(uri, e.gherkinDocument);
    collectKeywords(e.gherkinDocument, keywords);
    for (const [id, line] of astLines(e.gherkinDocument)) stepLines.set(id, line);
  }
  const tests: TestView[] = envelopes.flatMap((e) => {
    if (!e.pickle) return [];
    const pickle = e.pickle;
    const doc = docs.get(pickle.uri);
    return [{
      feature: doc?.feature?.name ?? "",
      uri: pickle.uri,
      line: pickle.location?.line ?? 0,
      name: pickle.name,
      tags: pickle.tags.map((t) => t.name),
      steps: pickle.steps.map((step) => {
        const ids = step.astNodeIds;
        return {
          keyword: ids.map((id) => keywords.get(id)).find(Boolean) ?? "",
          text: step.text,
          line: ids.map((id) => stepLines.get(id)).find((line) => line !== undefined),
          docString: step.argument?.docString?.content,
          rows: step.argument?.dataTable?.rows.map((r) => r.cells.map((c) => c.value)),
        };
      }),
    }];
  });

  const queries: StepDefinitionQuery[] = [];
  for (const test of tests) {
    test.steps.forEach((step, stepIndex) => {
      queries.push({
        uri: test.uri,
        line: test.line,
        stepIndex,
        text: step.text,
      });
    });
  }
  let definitions: LanguageDefinitionFiles | undefined;
  try {
    definitions = await runner.language.stepDefinitions(
      runner.root,
      runner.configuration,
      queries,
    );
  } catch (error) {
    console.error(
      `pepperoni: failed to resolve step definitions: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
  if (definitions) {
    for (const test of tests) {
      test.steps.forEach((step, stepIndex) => {
        const query: StepDefinitionQuery = {
          uri: test.uri,
          line: test.line,
          stepIndex,
          text: step.text,
        };
        const location = definitions.locations[stepDefinitionQueryKey(query)];
        if (location) step.definition = location;
      });
    }
  }
  return tests;
}

let currentTests: TestView[] = await listTests();

const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "patches",
  "result",
  ".direnv",
]);

const CONFIG_FILES = new Set([
  "cucumber.js",
  "cucumber.cjs",
  "cucumber.mjs",
  "cucumber.json",
  "cucumber.yaml",
  "cucumber.yml",
  "go.mod",
  "Gemfile",
]);

type ChangeKind = "feature" | "config" | "support";

function classifyChange(filePath: string): ChangeKind | undefined {
  const rel = path.relative(runner.root, path.resolve(filePath));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  const segments = rel.split(path.sep);
  if (segments.some((segment) => IGNORED_SEGMENTS.has(segment))) return undefined;
  const base = segments[segments.length - 1];
  if (base.endsWith(".feature")) return "feature";
  if (
    CONFIG_FILES.has(base) ||
    base.endsWith("_test.go")
  ) return "config";
  if (
    /\.(js|cjs|mjs|ts|mts|cts|rb|go)$/.test(base) &&
    (rel.includes("features/") || rel.includes("features\\"))
  ) return "support";
  return undefined;
}

let refreshChain = Promise.resolve();

function scheduleRefresh(changedPaths: string[]): void {
  refreshChain = refreshChain
    .then(() => refreshProject(changedPaths))
    .catch((error) => {
      console.error(
        `pepperoni: failed to refresh tests: ${error instanceof Error ? error.message : error}`,
      );
    });
}

async function refreshProject(changedPaths: string[]): Promise<void> {
  const kinds = new Set<ChangeKind>();
  for (const changed of changedPaths) {
    const kind = classifyChange(changed);
    if (kind) kinds.add(kind);
  }
  if (kinds.size === 0) return;

  const configChanged = kinds.has("config");
  if (configChanged) {
    try {
      await runner.reload();
    } catch (error) {
      console.error(
        `pepperoni: failed to reload config: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  if (configChanged || kinds.has("feature") || kinds.has("support")) {
    const previous = new Map(currentTests.map((test) => [testKey(test), JSON.stringify(test)]));
    const previousKeys = new Set(previous.keys());
    let updated: TestView[];
    try {
      updated = await listTests();
    } catch (error) {
      console.error(
        `pepperoni: failed to list tests: ${error instanceof Error ? error.message : error}`,
      );
      return;
    }
    const keys = updated.map(testKey);
    const keySet = new Set(keys);
    const clear: string[] = [];
    for (const key of previousKeys) {
      if (!keySet.has(key)) clear.push(key);
    }
    for (const test of updated) {
      const key = testKey(test);
      if (
        configChanged || kinds.has("support") || previous.get(key) !== JSON.stringify(test)
      ) {
        clear.push(key);
      }
    }
    currentTests = updated;
    runController.syncTests(keys, clear);
    serverEvents$.next({ type: "tests", tests: currentTests });
  }
}

async function watchProject(): Promise<void> {
  try {
    const watcher = Deno.watchFs(runner.root, { recursive: true });
    const pending = new Set<string>();
    const changes$ = new Subject<void>();
    changes$.pipe(debounceTime(200)).subscribe(() => {
      const changed = [...pending];
      pending.clear();
      scheduleRefresh(changed);
    });
    for await (const event of watcher) {
      for (const filePath of event.paths) {
        if (!classifyChange(filePath)) continue;
        pending.add(filePath);
        changes$.next();
      }
    }
  } catch (error) {
    console.error(
      `pepperoni: file watcher unavailable: ${error instanceof Error ? error.message : error}`,
    );
  }
}

void watchProject();

const encoder = new TextEncoder();

function sseEvent(event: ServerEvent): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
}

/** Long-lived SSE stream of run events; the first event is always a snapshot. */
function eventStream(request: Request): Response {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe = () => {};
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (timer !== undefined) clearInterval(timer);
    try {
      controller?.close();
    } catch {
      // already closed by the client
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      c.enqueue(sseEvent({
        type: "snapshot",
        state: runController.state,
        tests: currentTests,
      }));
      const subscription = serverEvents$.subscribe((event) => {
        try {
          c.enqueue(sseEvent(event));
        } catch {
          cleanup();
        }
      });
      unsubscribe = () => subscription.unsubscribe();
      timer = setInterval(() => {
        try {
          c.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, 15_000);
      request.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      "connection": "keep-alive",
    },
  });
}

async function openFileRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("method not allowed", { status: 405 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("invalid JSON", { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return new Response("invalid request", { status: 400 });
  }
  const { path: requestedPath, line, column } = body as Record<string, unknown>;
  if (typeof requestedPath !== "string" || !requestedPath) {
    return new Response("path is required", { status: 400 });
  }
  const absolute = path.resolve(runner.root, requestedPath);
  const relative = path.relative(runner.root, absolute);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return new Response("path is outside the project root", { status: 400 });
  }
  let stat: Deno.FileInfo;
  try {
    stat = await Deno.stat(absolute);
  } catch {
    return new Response("file not found", { status: 404 });
  }
  if (!stat.isFile) return new Response("not a file", { status: 400 });

  const lineNumber = typeof line === "number" && line > 0 ? Math.floor(line) : undefined;
  const columnNumber = typeof column === "number" && column > 0
    ? Math.floor(column)
    : undefined;
  try {
    if (!openInEditor(absolute, lineNumber, columnNumber)) {
      return new Response("no editor configured", { status: 500 });
    }
  } catch (error) {
    return new Response(
      error instanceof Error ? error.message : String(error),
      { status: 500 },
    );
  }
  return new Response(null, { status: 204 });
}

function parseSelection(value: unknown): Selection | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const body = value as Record<string, unknown>;
  const paths = body.paths;
  const names = body.names;
  const tags = body.tags;
  if (
    paths !== undefined &&
    (!Array.isArray(paths) || !paths.every((p) => typeof p === "string"))
  ) return undefined;
  if (
    names !== undefined &&
    (!Array.isArray(names) || !names.every((n) => typeof n === "string"))
  ) return undefined;
  if (tags !== undefined && typeof tags !== "string") return undefined;
  return {
    ...(paths !== undefined ? { paths: paths as string[] } : {}),
    ...(names !== undefined ? { names: names as string[] } : {}),
    ...(tags !== undefined ? { tags: tags as string } : {}),
  };
}

Deno.serve(
  { hostname: "127.0.0.1", port: Number(Deno.env.get("PORT") ?? "8787") },
  async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/events") {
      if (request.method !== "GET") {
        return new Response("method not allowed", { status: 405 });
      }
      return eventStream(request);
    }
    if (url.pathname === "/api/run") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      let requested: Selection | undefined;
      try {
        requested = parseSelection(await request.json());
      } catch {
        requested = undefined;
      }
      if (!requested) {
        return new Response("invalid selection", { status: 400 });
      }
      const runId = runController.start({ ...selection, ...requested });
      if (!runId) {
        return new Response("a run is already in progress", { status: 409 });
      }
      return Response.json({ runId }, { status: 202 });
    }
    if (url.pathname === "/api/open") {
      return await openFileRequest(request);
    }
    if (url.pathname === "/api/stop") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      if (!runController.stop()) {
        return new Response("no run in progress", { status: 409 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/tests") {
      return Response.json(currentTests);
    }
    if (url.pathname === "/client.js") {
      return new Response(clientJs, {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      });
    }
    return new Response(renderPage(currentTests), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
);
