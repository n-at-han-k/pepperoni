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
import { Runner, type Selection } from "./runner.ts";
import type { TestView } from "./src/types.ts";
import type { RunEvent } from "./src/run_state.ts";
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

const encoder = new TextEncoder();

function sseEvent(event: RunEvent): Uint8Array {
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
      c.enqueue(sseEvent({ type: "snapshot", state: runController.state }));
      unsubscribe = runController.subscribe((event) => {
        try {
          c.enqueue(sseEvent(event));
        } catch {
          cleanup();
        }
      });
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
      return Response.json(await listTests());
    }
    if (url.pathname === "/client.js") {
      return new Response(clientJs, {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      });
    }
    return new Response(renderPage(await listTests()), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
);
