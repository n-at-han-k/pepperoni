import type { Envelope, TestStepResultStatus } from "@cucumber/messages";
import path from "node:path";
import type { Language } from "./types.ts";
import { sourcesConfiguration } from "./support/config.ts";
import { astLines, key, type SourcedPickle } from "./support/pickles.ts";
import { parseJson, spawn } from "./support/process.ts";

/**
 * godog's `events` formatter (legacy schema 0.1.0, not Cucumber Messages).
 * https://github.com/cucumber/godog/blob/main/internal/formatters/fmt_events.go
 */
interface GodogEvent {
  event: string;
  location?: string;
  timestamp?: number;
  status?: string;
  summary?: string;
  mimeType?: string;
  body?: string;
  fileName?: string;
}

const STATUS: Record<string, TestStepResultStatus> = {
  passed: "PASSED" as TestStepResultStatus,
  failed: "FAILED" as TestStepResultStatus,
  skipped: "SKIPPED" as TestStepResultStatus,
  undefined: "UNDEFINED" as TestStepResultStatus,
  pending: "PENDING" as TestStepResultStatus,
  ambiguous: "AMBIGUOUS" as TestStepResultStatus,
};

const timestamp = (ms = Date.now()) => ({
  seconds: Math.floor(ms / 1000),
  nanos: (ms % 1000) * 1_000_000,
});

const duration = (ms: number) => ({
  seconds: Math.floor(ms / 1000),
  nanos: (ms % 1000) * 1_000_000,
});

/**
 * godog projects: runs `go test` and translates godog's `events` formatter
 * into Cucumber Messages.
 *
 * The test suite must take godog's flags and paths from the command line,
 * as in godog's README:
 *
 *   godog.BindCommandLineFlags("godog.", &opts)   // in init()
 *   pflag.Parse(); opts.Paths = pflag.Args()      // in TestMain
 */
export const go: Language = {
  async findConfig(root) {
    const file = path.join(root, "go.mod");
    try {
      const mod = await Deno.readTextFile(file);
      return mod.includes("github.com/cucumber/godog") ? file : null;
    } catch {
      return null;
    }
  },

  // godog keeps its options in Go code; read `Paths: []string{...}` from the tests.
  async loadConfiguration(root) {
    const paths: string[] = [];
    const scan = async (dir: string): Promise<void> => {
      for await (const entry of Deno.readDir(dir)) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory) {
          if (entry.name === "vendor" || entry.name === "testdata" || entry.name.startsWith(".")) continue;
          await scan(full);
        } else if (entry.name.endsWith("_test.go")) {
          const source = await Deno.readTextFile(full);
          const match = source.match(/Paths:\s*\[\]string\{([^}]*)\}/);
          if (match) paths.push(...[...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
        }
      }
    };
    await scan(root);
    return sourcesConfiguration(root, paths.length ? paths : ["features"]);
  },

  async stepDefinitions(root, _configuration, queries) {
    if (queries.length === 0) return { files: [], locations: {} };
    const files = new Set<string>();
    const definitions: Array<{ uri: string; line: number; pattern: RegExp }> = [];

    const scan = async (dir: string): Promise<void> => {
      for await (const entry of Deno.readDir(dir)) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory) {
          if (
            entry.name === "vendor" ||
            entry.name === "testdata" ||
            entry.name.startsWith(".")
          ) continue;
          await scan(full);
        } else if (entry.name.endsWith("_test.go")) {
          const uri = path.relative(root, full).split(path.sep).join("/");
          const lines = (await Deno.readTextFile(full)).split(/\r?\n/);
          let found = false;
          for (let i = 0; i < lines.length; i++) {
            const match = lines[i].match(/\.Step\(\s*(?:`([^`]*)`|"((?:\\.|[^"\\])*)"|'([^']*)')/);
            if (!match) continue;
            const source = match[1] ?? match[2] ?? match[3] ?? "";
            let patternSource = source;
            if (match[2] !== undefined) {
              try {
                patternSource = JSON.parse(`"${source}"`) as string;
              } catch {
                // keep the raw pattern
              }
            }
            try {
              const pattern = new RegExp(patternSource.replace(/\(\?P</g, "(?<"));
              definitions.push({ uri, line: i + 1, pattern });
              found = true;
            } catch {
              // unsupported regexp syntax
            }
          }
          if (found) files.add(uri);
        }
      }
    };

    try {
      await scan(root);
    } catch {
      return { files: [], locations: {} };
    }

    const locations: Record<string, import("./types.ts").SourceLocation> = {};
    for (const query of queries) {
      const definition = definitions.find((candidate) => {
        candidate.pattern.lastIndex = 0;
        return candidate.pattern.test(query.text);
      });
      if (definition) {
        locations[`${query.uri}:${query.line}:${query.stepIndex}`] = {
          uri: definition.uri,
          line: definition.line,
        };
      }
    }
    return { files: [...files].sort(), locations };
  },

  runtime: (root, signal) => ({
    // godog has no stepDefinition/hook messages to emit up front.
    // deno-lint-ignore require-await
    async create({ eventBroadcaster, newId, testRunStartedId, sourcedPickles, options }) {
      const emit = (envelope: Envelope) => eventBroadcaster.emit("envelope", envelope);

      interface Case {
        source: SourcedPickle;
        testCaseId: string;
        /** test step id per pickle step */
        stepIds: string[];
        /** gherkin line per pickle step */
        stepLines: number[];
        startedId?: string;
        current?: { index: number; started: number };
      }
      const cases = new Map<string, Case>();
      for (const source of sourcedPickles) {
        const lines = astLines(source.gherkinDocument);
        cases.set(key(root, source.pickle.uri, source.location.line), {
          source,
          testCaseId: newId(),
          stepIds: source.pickle.steps.map(() => newId()),
          stepLines: source.pickle.steps.map((s) => lines.get(s.astNodeIds[0]) ?? 0),
        });
      }

      // godog only honours one `file:line` per file, so a file with several
      // selected scenarios runs whole; events for the rest are ignored.
      const byFile = Map.groupBy(sourcedPickles, (p) => p.pickle.uri);
      const paths = [...byFile].map(([uri, picks]) =>
        picks.length === 1 ? `${uri}:${picks[0].location.line}` : uri
      );

      return {
        async run() {
          for (const c of cases.values()) {
            emit({
              testCase: {
                id: c.testCaseId,
                pickleId: c.source.pickle.id,
                testRunStartedId,
                testSteps: c.source.pickle.steps.map((step, i) => ({
                  id: c.stepIds[i],
                  pickleStepId: step.id,
                  stepDefinitionIds: [],
                })),
              },
            });
          }

          const godogArgs = ["--godog.format=events", "--godog.no-colors"];
          if (options.failFast) godogArgs.push("--godog.stop-on-failure");
          const child = spawn(
            "go",
            ["test", "-count=1", "-v", ".", "-args", ...godogArgs, ...paths],
            root,
            signal,
          );

          let running: Case | undefined;
          let failed = false;
          let sawRunFinished = false;
          const at = (location = "") => {
            // godog may emit file:line or file:line:col (when given a file:line path).
            const m = location.match(/^(.*):(\d+):(\d+)$/) ?? location.match(/^(.*):(\d+)$/);
            if (m) return { file: m[1], line: Number(m[2]) };
            return { file: location, line: 0 };
          };
          const startStep = (c: Case, index: number, ms: number) => {
            c.current = { index, started: ms };
            emit({
              testStepStarted: {
                testCaseStartedId: c.startedId!,
                testStepId: c.stepIds[index],
                timestamp: timestamp(ms),
              },
            });
          };

          for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
            const ev = parseJson<GodogEvent>(line);
            if (!ev) continue;
            const ms = ev.timestamp ?? Date.now();

            switch (ev.event) {
              case "TestCaseStarted": {
                const { file, line } = at(ev.location);
                running = cases.get(key(root, file, line));
                if (!running) break;
                running.startedId = newId();
                emit({
                  testCaseStarted: {
                    id: running.startedId,
                    testCaseId: running.testCaseId,
                    attempt: 0,
                    timestamp: timestamp(ms),
                  },
                });
                break;
              }
              case "TestStepStarted": {
                if (!running) break;
                const index = running.stepLines.indexOf(at(ev.location).line);
                if (index >= 0) startStep(running, index, ms);
                break;
              }
              case "Attachment": {
                if (!running?.current) break;
                emit({
                  attachment: {
                    testCaseStartedId: running.startedId,
                    testStepId: running.stepIds[running.current.index],
                    body: ev.body ?? "",
                    mediaType: ev.mimeType ?? "text/plain",
                    fileName: ev.fileName,
                    contentEncoding: "IDENTITY" as never,
                    timestamp: timestamp(ms),
                  },
                });
                break;
              }
              case "TestStepFinished": {
                if (!running) break;
                const index = running.stepLines.indexOf(at(ev.location).line);
                if (index < 0) break;
                // skipped/undefined steps may finish without having started
                if (running.current?.index !== index) startStep(running, index, ms);
                const status = STATUS[ev.status ?? ""] ?? ("UNKNOWN" as TestStepResultStatus);
                if (
                  status === "FAILED" || status === "AMBIGUOUS" ||
                  (options.strict && (status === "UNDEFINED" || status === "PENDING"))
                ) failed = true;
                emit({
                  testStepFinished: {
                    testCaseStartedId: running.startedId!,
                    testStepId: running.stepIds[index],
                    testStepResult: {
                      status,
                      duration: duration(ms - running.current!.started),
                      message: ev.summary,
                      exception: ev.summary ? { type: "Error", message: ev.summary } : undefined,
                    },
                    timestamp: timestamp(ms),
                  },
                });
                running.current = undefined;
                break;
              }
              case "TestCaseFinished": {
                if (!running?.startedId) break;
                emit({
                  testCaseFinished: {
                    testCaseStartedId: running.startedId,
                    willBeRetried: false,
                    timestamp: timestamp(ms),
                  },
                });
                running = undefined;
                break;
              }
              case "TestRunFinished":
                sawRunFinished = true;
                break;
            }
          }

          const status = await child.status;
          if (!sawRunFinished) {
            return {
              success: false,
              exception: {
                type: "ProcessExited",
                message: `go test exited with code ${status.code}\n${child.stderr()}`,
              },
            };
          }
          if (!status.success) {
            return {
              success: false,
              exception: {
                type: "ProcessExited",
                message: `go test exited with code ${status.code}\n${child.stderr()}`,
              },
            };
          }
          return { success: !failed };
        },
      };
    },
  }),
};
