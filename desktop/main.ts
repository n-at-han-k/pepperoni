#!/usr/bin/env -S deno run -A
/**
 * pepperoni --language <javascript|ruby|go> [--root dir] [--mcp-port 8788]
 *
 * Opens the Pepperoni desktop window listing the project's tests and serves
 * the local MCP endpoint backed by the same live state.
 */
import { parseArgs } from "node:util";
import path from "node:path";
import { languages } from "./languages/index.ts";
import { ProjectApp, parseSelection } from "./src/project_app.ts";
import { type ServerEvent } from "./src/run_state.ts";
import { createMcpHandler, DEFAULT_MCP_PORT } from "./src/mcp_server.ts";
import { renderPage } from "./src/render.tsx";

const { values: args, positionals } = parseArgs({
  args: Deno.args,
  allowPositionals: true,
  options: {
    language: { type: "string" },
    root: { type: "string" },
    name: { type: "string", multiple: true },
    tags: { type: "string" },
    "mcp-port": { type: "string" },
  },
});

const language = languages[args.language ?? ""];
if (!language) {
  console.error(`--language must be one of: ${Object.keys(languages).join(", ")}`);
  Deno.exit(2);
}

// The hydration client is bundled ahead of time (`deno task bundle`) and
// embedded in the desktop binary with `--include dist/client.js`.
const clientJs = await Deno.readTextFile(new URL("./dist/client.js", import.meta.url));
const selection = {
  paths: positionals,
  names: args.name,
  tags: args.tags,
};

const app = await ProjectApp.open(
  args.language ?? "",
  language,
  path.resolve(args.root ?? "."),
  selection,
);

const mcpHandler = createMcpHandler(app);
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
        state: app.state,
        tests: app.currentTests,
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
      }));
      const subscription = app.serverEvents$.subscribe((event) => {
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
  const lineNumber = typeof line === "number" && line > 0 ? Math.floor(line) : undefined;
  const columnNumber = typeof column === "number" && column > 0
    ? Math.floor(column)
    : undefined;
  const result = await app.openFile(requestedPath, lineNumber, columnNumber);
  if (!result.ok) return new Response(result.error, { status: result.status });
  return new Response(null, { status: 204 });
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
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      return await mcpHandler(request);
    }
    if (url.pathname === "/api/run") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      let requested = undefined;
      try {
        requested = parseSelection(await request.json());
      } catch {
        requested = undefined;
      }
      if (!requested) {
        return new Response("invalid selection", { status: 400 });
      }
      const runId = app.start(requested);
      if (!runId) {
        return new Response("a run is already in progress", { status: 409 });
      }
      return Response.json({ runId }, { status: 202 });
    }
    if (url.pathname === "/api/open") {
      return await openFileRequest(request);
    }
    if (url.pathname === "/api/save-results") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      let enabled: unknown;
      try {
        enabled = (await request.json())?.enabled;
      } catch {}
      if (typeof enabled !== "boolean") {
        return new Response("invalid enabled flag", { status: 400 });
      }
      app.setSaveResults(enabled);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/stop") {
      if (request.method !== "POST") {
        return new Response("method not allowed", { status: 405 });
      }
      if (!app.stop()) {
        return new Response("no run in progress", { status: 409 });
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/tests") {
      return Response.json(app.currentTests);
    }
    if (url.pathname === "/client.js") {
      return new Response(clientJs, {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      });
    }
    return new Response(renderPage(app.currentTests), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
);

// Stable local MCP endpoint sharing the exact state above.
const mcpPort = Number(
  args["mcp-port"] ?? Deno.env.get("PEPPERONI_MCP_PORT") ?? String(DEFAULT_MCP_PORT),
);
try {
  Deno.serve({ hostname: "127.0.0.1", port: mcpPort }, async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      return await mcpHandler(request);
    }
    return new Response("not found", { status: 404 });
  });
  console.error(`Pepperoni MCP server listening on http://127.0.0.1:${mcpPort}/mcp`);
} catch (error) {
  console.error(
    `pepperoni: failed to start MCP server on port ${mcpPort}: ${
      error instanceof Error ? error.message : error
    }`,
  );
}
