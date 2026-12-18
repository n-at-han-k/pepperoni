import { debounceTime, Subject, type Subscription } from "rxjs";
import type { Envelope, FeatureChild, GherkinDocument, RuleChild, Step } from "@cucumber/messages";
import path from "node:path";
import type { Language } from "../languages/index.ts";
import { astLines } from "../languages/support/pickles.ts";
import { Runner, type Selection } from "../runner.ts";
import type { TestView } from "./types.ts";
import { EMPTY_RUN_STATE, type ServerEvent, type RunState, testKey } from "./run_state.ts";
import { RunController } from "./run_server.ts";
import { openInEditor } from "./open_editor.ts";
import { StepIndex } from "./step_index.ts";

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

export type OpenFileResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/** Parse a run selection body shared by the HTTP API and MCP tools. */
export function parseSelection(value: unknown): Selection | undefined {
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

/** Shared application state for the UI HTTP API, SSE stream, and MCP endpoint. */
export class ProjectApp {
  readonly runner: Runner;
  readonly languageName: string;
  readonly selection: Selection;
  readonly runController: RunController;
  readonly serverEvents$ = new Subject<ServerEvent>();

  currentTests: TestView[] = [];
  testsRevision = 0;
  runRevision = 0;

  #refreshChain: Promise<void> = Promise.resolve();
  #watchers: Deno.FsWatcher[] = [];
  #stepIndex?: StepIndex;

  private constructor(
    runner: Runner,
    languageName: string,
    selection: Selection,
    initialState?: RunState,
  ) {
    this.runner = runner;
    this.languageName = languageName;
    this.selection = selection;
    this.runController = new RunController(
      runner,
      path.join(runner.root, ".pepperoni-results.json"),
      initialState,
    );
    this.runController.subscribe((event) => {
      this.runRevision++;
      this.serverEvents$.next(event);
    });
  }

  static async open(
    languageName: string,
    language: Language,
    root: string,
    selection: Selection,
  ): Promise<ProjectApp> {
    const runner = await Runner.open(language, root);
    const resultsPath = path.join(root, ".pepperoni-results.json");
    let initialState: RunState | undefined;
    try {
      const saved = JSON.parse(await Deno.readTextFile(resultsPath)) as RunState;
      if (saved && typeof saved === "object" && saved.tests) {
        initialState = { ...EMPTY_RUN_STATE, status: "idle", tests: saved.tests, runKeys: saved.runKeys, saveResults: true };
      }
    } catch {}
    const app = new ProjectApp(runner, languageName, selection, initialState);
    app.#stepIndex = await StepIndex.open(runner.root, languageName, [
      ...(runner.configuration.support.requirePaths ?? []),
      ...(runner.configuration.support.importPaths ?? []),
    ]);
    app.currentTests = await app.listTests();
    app.testsRevision = 1;
    app.#startWatching();
    return app;
  }

  get running(): boolean {
    return this.runController.running;
  }

  get state(): RunState {
    return this.runController.state;
  }

  /** Start a run using the startup selection plus the request selection. */
  start(selection: Selection = {}): string | undefined {
    return this.runController.start({ ...this.selection, ...selection });
  }

  stop(): boolean {
    return this.runController.stop();
  }

  async waitForRun(
    timeoutMs = 60_000,
  ): Promise<{ timedOut: boolean; state: RunState }> {
    if (!this.running) {
      return { timedOut: false, state: this.runController.state };
    }
    return await new Promise((resolve) => {
      let subscription: Subscription | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        subscription?.unsubscribe();
        if (timer !== undefined) clearTimeout(timer);
      };
      subscription = this.serverEvents$.subscribe((event) => {
        if (event.type !== "runFinished") return;
        cleanup();
        resolve({ timedOut: false, state: this.runController.state });
      });
      timer = setTimeout(() => {
        cleanup();
        resolve({ timedOut: true, state: this.runController.state });
      }, Math.max(0, timeoutMs));
    });
  }

  async waitForTestsChange(
    sinceRevision: number,
    timeoutMs = 60_000,
  ): Promise<{ timedOut: boolean; testsRevision: number }> {
    if (this.testsRevision !== sinceRevision) {
      return { timedOut: false, testsRevision: this.testsRevision };
    }
    return await new Promise((resolve) => {
      let subscription: Subscription | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        subscription?.unsubscribe();
        if (timer !== undefined) clearTimeout(timer);
      };
      subscription = this.serverEvents$.subscribe((event) => {
        if (event.type !== "tests") return;
        cleanup();
        resolve({ timedOut: false, testsRevision: this.testsRevision });
      });
      timer = setTimeout(() => {
        cleanup();
        resolve({ timedOut: true, testsRevision: this.testsRevision });
      }, Math.max(0, timeoutMs));
    });
  }

  async openFile(
    relativePath: string,
    line?: number,
    column?: number,
  ): Promise<OpenFileResult> {
    const absolute = path.resolve(this.runner.root, relativePath);
    const inside = this.#configDirs().some((dir) => {
      const relative = path.relative(dir, absolute);
      return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    });
    if (!inside) {
      return { ok: false, status: 400, error: "path is outside the project root" };
    }
    let stat: Deno.FileInfo;
    try {
      stat = await Deno.stat(absolute);
    } catch {
      return { ok: false, status: 404, error: "file not found" };
    }
    if (!stat.isFile) {
      return { ok: false, status: 400, error: "not a file" };
    }
    const lineNumber = typeof line === "number" && line > 0 ? Math.floor(line) : undefined;
    const columnNumber = typeof column === "number" && column > 0
      ? Math.floor(column)
      : undefined;
    try {
      if (!(await openInEditor(absolute, lineNumber, columnNumber))) {
        return { ok: false, status: 500, error: "no editor configured" };
      }
    } catch (error) {
      return {
        ok: false,
        status: 500,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return { ok: true };
  }

  setSaveResults(enabled: boolean): void {
    this.runController.setSaveResults(enabled);
  }

  close(): void {
    for (const watcher of this.#watchers) watcher.close();
    this.runController.stop();
  }

  /** Parse the project's feature files into view models and step definitions. */
  async listTests(): Promise<TestView[]> {
    const envelopes: Envelope[] = await this.runner.list(this.selection);
    const docs = new Map<string, GherkinDocument>();
    const keywords = new Map<string, string>();
    const scenarioKeywords = new Map<string, string>();
    const stepLines = new Map<string, number>();
    for (const envelope of envelopes) {
      if (!envelope.gherkinDocument) continue;
      const uri = envelope.gherkinDocument.uri ?? "";
      docs.set(uri, envelope.gherkinDocument);
      collectKeywords(envelope.gherkinDocument, keywords, scenarioKeywords);
      for (const [id, line] of astLines(envelope.gherkinDocument)) stepLines.set(id, line);
    }
    const tests: TestView[] = envelopes.flatMap((envelope) => {
      if (!envelope.pickle) return [];
      const pickle = envelope.pickle;
      const doc = docs.get(pickle.uri);
      return [{
        feature: doc?.feature?.name ?? "",
        featureKeyword: doc?.feature?.keyword,
        uri: pickle.uri,
        line: pickle.location?.line ?? 0,
        // First astNodeId is the scenario (example rows add a second id).
        keyword: scenarioKeywords.get(pickle.astNodeIds[0]),
        name: pickle.name,
        tags: pickle.tags.map((tag) => tag.name),
        steps: pickle.steps.map((step) => {
          const ids = step.astNodeIds;
          return {
            keyword: ids.map((id) => keywords.get(id)).find(Boolean) ?? "",
            text: step.text,
            line: ids.map((id) => stepLines.get(id)).find((line) => line !== undefined),
            docString: step.argument?.docString?.content,
            rows: step.argument?.dataTable?.rows.map((row) =>
              row.cells.map((cell) => cell.value)
            ),
          };
        }),
      }];
    });

    for (const test of tests) {
      for (const step of test.steps) {
        const location = this.#stepIndex?.find(step.text);
        if (location) step.definition = location;
      }
    }
    return tests;
  }

  #classifyChange(filePath: string): ChangeKind | undefined {
    const rel = path.relative(this.runner.root, path.resolve(filePath));
    if (!rel || path.isAbsolute(rel)) return undefined;
    const segments = rel.split(path.sep);
    if (segments.some((segment) => IGNORED_SEGMENTS.has(segment))) return undefined;
    const base = segments[segments.length - 1];
    if (base.endsWith(".feature")) return "feature";
    if (CONFIG_FILES.has(base) || base.endsWith("_test.go")) return "config";
    if (
      /\.(js|cjs|mjs|ts|mts|cts|rb|go)$/.test(base) &&
      (rel.includes("features/") || rel.includes("features\\"))
    ) return "support";
    return undefined;
  }

  #scheduleRefresh(changedPaths: string[]): void {
    this.#refreshChain = this.#refreshChain
      .then(() => this.#refreshProject(changedPaths))
      .catch((error) => {
        console.error(
          `pepperoni: failed to refresh tests: ${
            error instanceof Error ? error.message : error
          }`,
        );
      });
  }

  async #refreshProject(changedPaths: string[]): Promise<void> {
    const kinds = new Set<ChangeKind>();
    for (const changed of changedPaths) {
      const kind = this.#classifyChange(changed);
      if (kind) kinds.add(kind);
    }
    if (kinds.size === 0) return;

    const configChanged = kinds.has("config");
    if (configChanged) {
      try {
        await this.runner.reload();
      } catch (error) {
        console.error(
          `pepperoni: failed to reload config: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }

    if (configChanged || kinds.has("support")) {
      await this.#stepIndex?.rebuild();
    }

    if (configChanged || kinds.has("feature") || kinds.has("support")) {
      const previous = new Map(
        this.currentTests.map((test) => [testKey(test), JSON.stringify(test)]),
      );
      const previousKeys = new Set(previous.keys());
      let updated: TestView[];
      try {
        updated = await this.listTests();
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
      this.currentTests = updated;
      this.runController.syncTests(keys, clear);
      this.testsRevision++;
      this.serverEvents$.next({ type: "tests", tests: this.currentTests });
    }
  }

  /** The root plus every directory the config's paths/require point at;
   *  features and step/support files may live outside the root. */
  #configDirs(): string[] {
    const dirs = [this.runner.root];
    for (const pattern of [
      ...(this.runner.configuration.sources.paths ?? []),
      ...(this.runner.configuration.support.requirePaths ?? []),
      ...(this.runner.configuration.support.importPaths ?? []),
    ]) {
      dirs.push(path.resolve(this.runner.root, path.dirname(pattern.split("*")[0])));
    }
    return dirs;
  }

  #startWatching(): void {
    void this.#watchProject();
  }

  async #watchProject(): Promise<void> {
    try {
      const dirs = new Set(this.#configDirs());
      const pending = new Set<string>();
      const changes$ = new Subject<void>();
      changes$.pipe(debounceTime(200)).subscribe(() => {
        const changed = [...pending];
        pending.clear();
        this.#scheduleRefresh(changed);
      });
      await Promise.all([...dirs].map(async (dir) => {
        const watcher = Deno.watchFs(dir, { recursive: true });
        this.#watchers.push(watcher);
        for await (const event of watcher) {
          for (const filePath of event.paths) {
            if (!this.#classifyChange(filePath)) continue;
            pending.add(filePath);
            changes$.next();
          }
        }
      }));
    } catch (error) {
      console.error(
        `pepperoni: file watcher unavailable: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }
}

function collectKeywords(
  doc: GherkinDocument,
  keywords: Map<string, string>,
  scenarioKeywords: Map<string, string>,
): void {
  const addSteps = (steps: readonly Step[]) => {
    for (const step of steps) keywords.set(step.id, step.keyword);
  };
  const walk = (children: readonly (FeatureChild | RuleChild)[]) => {
    for (const child of children) {
      if (child.background) addSteps(child.background.steps);
      if (child.scenario) {
        scenarioKeywords.set(child.scenario.id, child.scenario.keyword);
        addSteps(child.scenario.steps);
      }
      if ("rule" in child && child.rule) walk(child.rule.children);
    }
  };
  if (doc.feature) walk(doc.feature.children);
}
