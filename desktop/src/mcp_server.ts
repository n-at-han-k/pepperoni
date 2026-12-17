import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import * as z from "zod/v4";
import type { ProjectApp } from "./project_app.ts";
import type { RunState, TestState, TestStatus } from "./run_state.ts";
import { testKey } from "./run_state.ts";
import type { TestView } from "./types.ts";

export const DEFAULT_MCP_PORT = 8788;

function jsonResource(uri: string, value: unknown) {
  return {
    contents: [{
      uri,
      mimeType: "application/json",
      text: JSON.stringify(value, null, 2),
    }],
  };
}

function toolOk(value: unknown) {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    ...(isObject ? { structuredContent: value as Record<string, unknown> } : {}),
  };
}

function toolError(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

function isLocalOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function summarizeState(state: RunState) {
  const entries = state.runKeys?.length
    ? state.runKeys.map((key) => state.tests[key]).filter(Boolean)
    : Object.values(state.tests);
  const statuses = entries.map((test) => test.status);
  const count = (status: TestStatus) => statuses.filter((value) => value === status).length;
  return {
    status: state.status,
    runId: state.runId ?? null,
    durationMs: state.durationMs ?? null,
    total: statuses.length,
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    undefined: count("undefined"),
    ambiguous: count("ambiguous"),
  };
}

function overview(app: ProjectApp) {
  return {
    project: {
      root: app.runner.root,
      language: app.languageName,
    },
    testsRevision: app.testsRevision,
    runRevision: app.runRevision,
    running: app.running,
    testsCount: app.currentTests.length,
    run: app.state,
    summary: summarizeState(app.state),
  };
}

function compactTest(test: TestView, state: RunState) {
  const key = testKey(test);
  const result = state.tests[key];
  return {
    key,
    feature: test.feature,
    name: test.name,
    uri: test.uri,
    line: test.line,
    tags: test.tags,
    status: result?.status ?? null,
    durationMs: result?.durationMs ?? null,
  };
}

function findTest(app: ProjectApp, key: string) {
  return app.currentTests.find((test) => testKey(test) === key);
}

export function createMcpServer(app: ProjectApp): McpServer {
  const server = new McpServer({
    name: "pepperoni",
    version: "0.1.0",
  });

  // Resources
  server.registerResource(
    "state",
    "pepperoni://state",
    {
      title: "Pepperoni state",
      description: "Project, revision, and current run overview",
      mimeType: "application/json",
    },
    async (uri: URL) => jsonResource(uri.toString(), overview(app)),
  );

  server.registerResource(
    "tests",
    "pepperoni://tests",
    {
      title: "Pepperoni tests",
      description: "Current test catalog with steps and resolved definition locations",
      mimeType: "application/json",
    },
    async (uri: URL) =>
      jsonResource(uri.toString(), {
        testsRevision: app.testsRevision,
        tests: app.currentTests,
      }),
  );

  server.registerResource(
    "run",
    "pepperoni://run",
    {
      title: "Pepperoni current run",
      description: "Current run state including per-test and per-step results",
      mimeType: "application/json",
    },
    async (uri: URL) =>
      jsonResource(uri.toString(), {
        runRevision: app.runRevision,
        running: app.running,
        state: app.state,
      }),
  );

  server.registerResource(
    "test",
    new ResourceTemplate("pepperoni://test/{key}", { list: undefined }),
    {
      title: "Pepperoni test",
      description: "One test by encodeURIComponent(uri:line) key with latest results",
      mimeType: "application/json",
    },
    async (uri: URL, variables: Record<string, string | string[] | undefined>) => {
      const raw = String(variables.key ?? "");
      let key = raw;
      try {
        key = decodeURIComponent(raw);
      } catch {
        // keep raw value
      }
      const test = findTest(app, key);
      if (!test) throw new Error(`Test not found: ${key}`);
      return jsonResource(uri.toString(), {
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        test,
        state: app.state.tests[key] ?? null,
      });
    },
  );

  // Read/query tools
  server.registerTool(
    "get_state",
    {
      title: "Get Pepperoni state",
      description: "Return project metadata, revisions, running status, and current run state",
    },
    async () => toolOk(overview(app)),
  );

  server.registerTool(
    "list_tests",
    {
      title: "List tests",
      description:
        "List current tests with optional path, tag, name substring, and latest result status filters",
      inputSchema: {
        path: z.string().optional().describe("Match tests whose feature path contains this text"),
        tag: z.string().optional().describe("Filter by tag (with or without leading @)"),
        name: z.string().optional().describe("Case-insensitive substring of scenario name"),
        status: z.string().optional().describe("Filter by latest TestStatus"),
      },
    },
    async ({ path, tag, name, status }: {
      path?: string;
      tag?: string;
      name?: string;
      status?: string;
    }) => {
      const state = app.state;
      const wantedTag = tag && !tag.startsWith("@") ? `@${tag}` : tag;
      const nameLower = name?.toLowerCase();
      const tests = app.currentTests.filter((test) => {
        if (path && !test.uri.includes(path)) return false;
        if (wantedTag && !test.tags.includes(wantedTag)) return false;
        if (nameLower && !test.name.toLowerCase().includes(nameLower)) return false;
        if (status && state.tests[testKey(test)]?.status !== status) return false;
        return true;
      }).map((test) => compactTest(test, state));
      return toolOk({
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        running: app.running,
        count: tests.length,
        tests,
      });
    },
  );

  server.registerTool(
    "get_test",
    {
      title: "Get test details",
      description: "Return a test's steps, resolved definitions, and latest result by key or uri+line",
      inputSchema: {
        key: z.string().optional().describe("Test key in uri:line form"),
        uri: z.string().optional().describe("Feature file uri"),
        line: z.number().int().optional().describe("Scenario line in feature file"),
      },
    },
    async ({ key, uri, line }: { key?: string; uri?: string; line?: number }) => {
      let resolvedKey = key;
      if (!resolvedKey) {
        if (!uri || line === undefined) {
          return toolError("Provide key or both uri and line");
        }
        resolvedKey = `${uri}:${line}`;
      }
      const test = findTest(app, resolvedKey);
      if (!test) return toolError(`Test not found: ${resolvedKey}`);
      return toolOk({
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        test,
        state: app.state.tests[resolvedKey] ?? null,
      });
    },
  );

  server.registerTool(
    "get_failures",
    {
      title: "Get failures",
      description: "Return tests with failed/undefined/ambiguous results and their failing step messages",
    },
    async () => {
      const state = app.state;
      const failures = app.currentTests.flatMap((test) => {
        const key = testKey(test);
        const result = state.tests[key];
        if (!result) return [];
        if (!["failed", "undefined", "ambiguous", "unknown"].includes(result.status)) {
          return [];
        }
        return [{
          ...compactTest(test, state),
          message: result.message ?? null,
          failedSteps: Object.entries(result.steps).flatMap(([index, step]) => {
            if (step.status === "passed" || step.status === "skipped") return [];
            const stepIndex = Number(index);
            return [{
              stepIndex,
              keyword: test.steps[stepIndex]?.keyword ?? "",
              text: test.steps[stepIndex]?.text ?? "",
              status: step.status,
              message: step.message ?? null,
              definition: test.steps[stepIndex]?.definition ?? null,
            }];
          }),
        }];
      });
      return toolOk({
        runRevision: app.runRevision,
        status: state.status,
        count: failures.length,
        failures,
      });
    },
  );

  // Actions on live state
  server.registerTool(
    "run_tests",
    {
      title: "Run tests",
      description:
        "Start a test run using paths/names/tags/testKeys; rejects if a run is already active. Optionally wait for completion.",
      inputSchema: {
        paths: z.array(z.string()).optional().describe("Feature file or :line locations"),
        names: z.array(z.string()).optional().describe("Scenario name regexes"),
        tags: z.string().optional().describe("Cucumber tag expression"),
        testKeys: z.array(z.string()).optional().describe("Test keys in uri:line form"),
        wait: z.boolean().optional().describe("Wait for run completion before returning"),
        timeoutMs: z.number().int().positive().optional().describe("Wait timeout in ms (default 60000)"),
      },
    },
    async ({ paths, names, tags, testKeys, wait, timeoutMs }: {
      paths?: string[];
      names?: string[];
      tags?: string;
      testKeys?: string[];
      wait?: boolean;
      timeoutMs?: number;
    }) => {
      const selection: {
        paths?: string[];
        names?: string[];
        tags?: string;
      } = {};
      const selectedPaths = [...(paths ?? [])];
      if (testKeys?.length) {
        const existing = new Set(app.currentTests.map((test) => testKey(test)));
        const unknown = testKeys.filter((key) => !existing.has(key));
        if (unknown.length) return toolError(`Unknown test key(s): ${unknown.join(", ")}`);
        selectedPaths.push(...testKeys);
      }
      if (selectedPaths.length) selection.paths = selectedPaths;
      if (names?.length) selection.names = names;
      if (tags) selection.tags = tags;
      const runId = app.start(selection);
      if (!runId) return toolError("A test run is already in progress");
      if (wait) {
        const result = await app.waitForRun(timeoutMs ?? 60_000);
        return toolOk({
          runId,
          timedOut: result.timedOut,
          testsRevision: app.testsRevision,
          runRevision: app.runRevision,
          state: result.state,
          summary: summarizeState(result.state),
        });
      }
      return toolOk({
        runId,
        status: "running",
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        state: app.state,
      });
    },
  );

  server.registerTool(
    "stop_tests",
    {
      title: "Stop tests",
      description: "Stop the currently running test process",
    },
    async () => {
      if (!app.stop()) return toolError("No test run is currently active");
      return toolOk({
        stopped: true,
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        state: app.state,
      });
    },
  );

  server.registerTool(
    "wait_for_run",
    {
      title: "Wait for run",
      description: "Wait for the active run to finish (or timeout) and return the resulting state",
      inputSchema: {
        timeoutMs: z.number().int().positive().optional().describe("Timeout in ms (default 60000)"),
      },
    },
    async ({ timeoutMs }: { timeoutMs?: number }) => {
      const result = await app.waitForRun(timeoutMs ?? 60_000);
      return toolOk({
        timedOut: result.timedOut,
        testsRevision: app.testsRevision,
        runRevision: app.runRevision,
        state: result.state,
        summary: summarizeState(result.state),
      });
    },
  );

  server.registerTool(
    "wait_for_tests_change",
    {
      title: "Wait for test catalog change",
      description: "Wait until the watcher increments testsRevision beyond sinceTestsRevision",
      inputSchema: {
        sinceTestsRevision: z.number().int().nonnegative(),
        timeoutMs: z.number().int().positive().optional().describe("Timeout in ms (default 60000)"),
      },
    },
    async ({ sinceTestsRevision, timeoutMs }: {
      sinceTestsRevision: number;
      timeoutMs?: number;
    }) => {
      const result = await app.waitForTestsChange(sinceTestsRevision, timeoutMs ?? 60_000);
      return toolOk({
        timedOut: result.timedOut,
        changed: !result.timedOut && result.testsRevision !== sinceTestsRevision,
        testsRevision: result.testsRevision,
        runRevision: app.runRevision,
        testsCount: app.currentTests.length,
        running: app.running,
      });
    },
  );

  server.registerTool(
    "open_file",
    {
      title: "Open file in editor",
      description: "Open a file under the project root in the user's editor at an optional line/column",
      inputSchema: {
        path: z.string().describe("Project-relative file path"),
        line: z.number().int().positive().optional(),
        column: z.number().int().positive().optional(),
      },
    },
    async ({ path: filePath, line, column }: {
      path: string;
      line?: number;
      column?: number;
    }) => {
      const result = await app.openFile(filePath, line, column);
      if (!result.ok) return toolError(`${result.status}: ${result.error}`);
      return toolOk({ opened: true, path: filePath, line: line ?? null, column: column ?? null });
    },
  );

  server.registerTool(
    "open_definition",
    {
      title: "Open step definition",
      description: "Open the resolved step definition file for a test's step",
      inputSchema: {
        key: z.string().describe("Test key in uri:line form"),
        stepIndex: z.number().int().nonnegative().describe("Zero-based step index"),
      },
    },
    async ({ key, stepIndex }: { key: string; stepIndex: number }) => {
      const test = findTest(app, key);
      if (!test) return toolError(`Test not found: ${key}`);
      const step = test.steps[stepIndex];
      if (!step) return toolError(`Step index ${stepIndex} is out of range`);
      const definition = step.definition;
      if (!definition) return toolError(`No step definition resolved for ${key} step ${stepIndex}`);
      const result = await app.openFile(definition.uri, definition.line, definition.column);
      if (!result.ok) return toolError(`${result.status}: ${result.error}`);
      return toolOk({ opened: true, key, stepIndex, definition });
    },
  );

  return server;
}

/** Handle a single Web-standard HTTP request for the Streamable HTTP MCP endpoint. */
export function createMcpHandler(
  app: ProjectApp,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const origin = request.headers.get("origin");
    if (origin && !isLocalOrigin(origin)) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Forbidden origin" },
        },
        { status: 403 },
      );
    }
    const requiredToken = Deno.env.get("PEPPERONI_MCP_TOKEN");
    if (requiredToken) {
      const authorization = request.headers.get("authorization");
      if (authorization !== `Bearer ${requiredToken}`) {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32000, message: "Unauthorized" },
          },
          { status: 401 },
        );
      }
    }
    if (request.method !== "POST") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Method not allowed." },
        }),
        {
          status: 405,
          headers: { allow: "POST", "content-type": "application/json" },
        },
      );
    }

    const server = createMcpServer(app);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } catch (error) {
      console.error(
        `pepperoni: MCP request failed: ${error instanceof Error ? error.message : error}`,
      );
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "Internal server error" },
        },
        { status: 500 },
      );
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  };
}
