import type { IExternalRuntimeFactory, IExternalRuntimeParams } from "@cucumber/cucumber/api";
import type {
  Envelope,
  Exception,
  GherkinDocument,
  Pickle,
  TestStepResultStatus,
} from "@cucumber/messages";
import path from "node:path";
import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";
import { astLines } from "./support/pickles.ts";
import { spawn } from "./support/process.ts";

const CONFIG_FILES = [
  "cucumber.properties",
  "junit-platform.properties",
  "build.sbt",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
];

const FEATURE_DIRS = ["src/test/resources/features", "src/test/resources", "features"];

interface RuntimeStepOutcome {
  status: TestStepResultStatus;
  message?: string;
  durationMs?: number;
}

interface RuntimeCaseOutcome {
  steps: RuntimeStepOutcome[];
  durationMs?: number;
}

function runtimeTimestamp(ms = Date.now()) {
  return {
    seconds: Math.floor(ms / 1000),
    nanos: (ms % 1000) * 1_000_000,
  };
}

function runtimeDuration(ms: number) {
  return runtimeTimestamp(Math.max(0, ms));
}

function pickleStepLines(
  source: { pickle: Pickle; gherkinDocument: GherkinDocument },
): number[] {
  const lines = astLines(source.gherkinDocument);
  return source.pickle.steps.map((step) => lines.get(step.astNodeIds[0]) ?? 0);
}

function allPassedOutcomes(count: number): RuntimeStepOutcome[] {
  return Array.from({ length: count }, () => ({
    status: "PASSED" as TestStepResultStatus,
  }));
}

function allSkippedOutcomes(count: number): RuntimeStepOutcome[] {
  return Array.from({ length: count }, () => ({
    status: "SKIPPED" as TestStepResultStatus,
  }));
}

function failureStepOutcomes(
  source: { pickle: Pickle; gherkinDocument: GherkinDocument },
  failingLine: number | undefined,
  status: TestStepResultStatus,
  message?: string,
): RuntimeStepOutcome[] {
  const lines = pickleStepLines(source);
  let failingIndex = failingLine === undefined ? -1 : lines.indexOf(failingLine);
  if (failingIndex < 0) failingIndex = 0;
  return source.pickle.steps.map((_, index) => {
    if (index < failingIndex) return { status: "PASSED" as TestStepResultStatus };
    if (index === failingIndex) return { status, message };
    return { status: "SKIPPED" as TestStepResultStatus };
  });
}

function normalizeScenarioName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function runtimeStatusFails(status: TestStepResultStatus, strict: boolean): boolean {
  if (status === "FAILED" || status === "AMBIGUOUS" || status === "UNKNOWN") return true;
  if (strict && (status === "PENDING" || status === "UNDEFINED")) return true;
  return false;
}

function emitRuntimeOutcomes(
  params: IExternalRuntimeParams,
  outcomeFor: (
    source: IExternalRuntimeParams["sourcedPickles"][number],
  ) => RuntimeCaseOutcome | undefined,
): { success: boolean; exception?: Exception } {
  const { eventBroadcaster, newId, sourcedPickles, testRunStartedId, options } = params;
  const emit = (envelope: Envelope) => eventBroadcaster.emit("envelope", envelope);
  const strict = options.strict !== false;
  let failed = false;

  const cases = sourcedPickles.map((source) => {
    const testCaseId = newId();
    const stepIds = source.pickle.steps.map(() => newId());
    emit({
      testCase: {
        id: testCaseId,
        pickleId: source.pickle.id,
        testRunStartedId,
        testSteps: source.pickle.steps.map((step, index) => ({
          id: stepIds[index],
          pickleStepId: step.id,
          stepDefinitionIds: [],
        })),
      },
    });
    return { source, testCaseId, stepIds, outcome: outcomeFor(source) };
  });

  for (const testCase of cases) {
    const startedMs = Date.now();
    const testCaseStartedId = newId();
    emit({
      testCaseStarted: {
        id: testCaseStartedId,
        testCaseId: testCase.testCaseId,
        attempt: 0,
        timestamp: runtimeTimestamp(startedMs),
      },
    });

    const expectedSteps = testCase.source.pickle.steps.length;
    const provided = testCase.outcome?.steps ?? [];
    let elapsed = 0;
    for (let index = 0; index < expectedSteps; index++) {
      const outcome = provided[index] ?? {
        status: "SKIPPED" as TestStepResultStatus,
      };
      const stepMs = Math.max(0, outcome.durationMs ?? 0);
      const startedAt = startedMs + elapsed;
      elapsed += stepMs;
      emit({
        testStepStarted: {
          testCaseStartedId,
          testStepId: testCase.stepIds[index],
          timestamp: runtimeTimestamp(startedAt),
        },
      });
      if (runtimeStatusFails(outcome.status, strict)) failed = true;
      emit({
        testStepFinished: {
          testCaseStartedId,
          testStepId: testCase.stepIds[index],
          testStepResult: {
            status: outcome.status,
            duration: runtimeDuration(stepMs),
            message: outcome.message,
            exception: outcome.message
              ? { type: "Error", message: outcome.message }
              : undefined,
          },
          timestamp: runtimeTimestamp(startedAt + stepMs),
        },
      });
    }

    const totalMs = testCase.outcome?.durationMs ?? elapsed;
    emit({
      testCaseFinished: {
        testCaseStartedId,
        willBeRetried: false,
        timestamp: runtimeTimestamp(startedMs + Math.max(totalMs, elapsed)),
      },
    });
  }

  return { success: !failed };
}


interface JvmBuildTool {
  command: string;
  args: string[];
  reportDirs: string[];
}

interface JvmReportCase {
  name: string;
  className: string;
  status: TestStepResultStatus;
  message?: string;
  failingLine?: number;
  durationMs: number;
  used: boolean;
}

async function jvmFileExists(file: string): Promise<boolean> {
  try {
    return (await Deno.stat(file)).isFile;
  } catch {
    return false;
  }
}

async function discoverJvmBuild(root: string): Promise<JvmBuildTool> {
  if (await jvmFileExists(path.join(root, "pom.xml"))) {
    const mvnw = path.join(root, "mvnw");
    return {
      command: await jvmFileExists(mvnw) ? mvnw : "mvn",
      args: ["-q", "-Dstyle.color=never", "test"],
      reportDirs: [path.join(root, "target", "surefire-reports")],
    };
  }
  if (
    await jvmFileExists(path.join(root, "build.gradle")) ||
    await jvmFileExists(path.join(root, "build.gradle.kts"))
  ) {
    const gradlew = path.join(root, "gradlew");
    return {
      command: await jvmFileExists(gradlew) ? gradlew : "gradle",
      args: ["test", "--console=plain"],
      reportDirs: [
        path.join(root, "build", "test-results", "test"),
        path.join(root, "build", "test-results", "testBinary"),
      ],
    };
  }
  throw new Error(`no Maven (pom.xml) or Gradle build found in ${root}`);
}

async function removeJvmReports(dirs: string[]): Promise<void> {
  for (const dir of dirs) {
    try {
      await Deno.remove(dir, { recursive: true });
    } catch {
      // not there
    }
  }
}

async function collectJvmXmlFiles(dirs: string[]): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string) => {
    let entries: Deno.DirEntry[];
    try {
      entries = [];
      for await (const entry of Deno.readDir(dir)) entries.push(entry);
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory) await walk(full);
      else if (entry.isFile && entry.name.endsWith(".xml")) files.push(full);
    }
  };
  for (const dir of dirs) await walk(dir);
  files.sort();
  return files;
}

function decodeJvmXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function jvmXmlAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  for (const match of source.matchAll(pattern)) {
    attributes[match[1]] = decodeJvmXmlEntities(match[2]);
  }
  return attributes;
}

function jvmXmlElements(
  xml: string,
  tag: string,
): Array<{ attributes: Record<string, string>; inner: string }> {
  const elements: Array<{ attributes: Record<string, string>; inner: string }> = [];
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, "g");
  for (const match of xml.matchAll(pattern)) {
    elements.push({
      attributes: jvmXmlAttributes(match[1]),
      inner: match[2],
    });
  }
  return elements;
}

function jvmXmlText(inner: string): string {
  return decodeJvmXmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
}

function firstReportLine(text: string): string {
  return text.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
}

function jvmFeatureLine(text: string): number | undefined {
  const match = text.match(/\.feature:(\d+)/);
  return match ? Number(match[1]) : undefined;
}

function parseJvmReport(xml: string): JvmReportCase[] {
  const cases: JvmReportCase[] = [];
  for (const testcase of jvmXmlElements(xml, "testcase")) {
    const attrs = testcase.attributes;
    const errorElements = [
      ...jvmXmlElements(testcase.inner, "error"),
      ...jvmXmlElements(testcase.inner, "failure"),
    ];
    let status = "PASSED" as TestStepResultStatus;
    let message: string | undefined;
    let failingLine: number | undefined;

    if (errorElements.length > 0) {
      const element = errorElements[0];
      const detailText = jvmXmlText(element.inner);
      const messageAttr = element.attributes.message ?? "";
      const typeAttr = element.attributes.type ?? detailText;
      failingLine = jvmFeatureLine(detailText) ?? jvmFeatureLine(messageAttr);
      if (/PendingException|PendingStep|pending step/i.test(typeAttr)) {
        status = "PENDING" as TestStepResultStatus;
      } else if (/UndefinedStepException/i.test(typeAttr)) {
        status = "UNDEFINED" as TestStepResultStatus;
      } else if (/AmbiguousStepDefinitionsException/i.test(typeAttr)) {
        status = "AMBIGUOUS" as TestStepResultStatus;
      } else {
        status = "FAILED" as TestStepResultStatus;
      }
      message = messageAttr || firstReportLine(detailText) || typeAttr || undefined;
    } else if (/<skipped\b/.test(testcase.inner)) {
      status = "SKIPPED" as TestStepResultStatus;
    }

    const seconds = Number(attrs.time ?? "0");
    cases.push({
      name: attrs.name ?? "",
      className: attrs.classname ?? "",
      status,
      message,
      failingLine,
      durationMs: Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0,
      used: false,
    });
  }
  return cases;
}

function takeJvmReport(
  reportCases: JvmReportCase[],
  source: IExternalRuntimeParams["sourcedPickles"][number],
): JvmReportCase | undefined {
  const pickle = source.pickle;
  const featureName = source.gherkinDocument.feature?.name ?? "";
  const normalizedName = normalizeScenarioName(pickle.name);
  const normalizedFeature = normalizeScenarioName(featureName);
  const candidates = reportCases.filter((report) => !report.used);
  let report = candidates.find((candidate) =>
    candidate.name === pickle.name &&
    (!candidate.className || !featureName || candidate.className === featureName)
  );
  report ??= candidates.find((candidate) =>
    normalizeScenarioName(candidate.name) === normalizedName &&
    (!candidate.className || !featureName ||
      normalizeScenarioName(candidate.className) === normalizedFeature)
  );
  report ??= candidates.find((candidate) =>
    normalizeScenarioName(candidate.name) === normalizedName
  );
  if (report) report.used = true;
  return report;
}

function jvmCaseOutcome(
  source: IExternalRuntimeParams["sourcedPickles"][number],
  report: JvmReportCase,
): RuntimeCaseOutcome {
  const count = source.pickle.steps.length;
  if (report.status === "PASSED") {
    return { steps: allPassedOutcomes(count), durationMs: report.durationMs };
  }
  if (report.status === "SKIPPED") {
    return { steps: allSkippedOutcomes(count), durationMs: report.durationMs };
  }
  return {
    steps: failureStepOutcomes(source, report.failingLine, report.status, report.message),
    durationMs: report.durationMs,
  };
}

function cucumberJvmRuntime(root: string, signal: AbortSignal): IExternalRuntimeFactory {
  return {
    async create(params) {
      return {
        async run() {
          let tool: JvmBuildTool;
          try {
            tool = await discoverJvmBuild(root);
          } catch (error) {
            return {
              success: false,
              exception: {
                type: "Configuration",
                message: error instanceof Error ? error.message : String(error),
              },
            };
          }

          await removeJvmReports(tool.reportDirs);
          const child = spawn(tool.command, tool.args, root, signal);
          const stdoutTail: string[] = [];
          for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
            stdoutTail.push(line);
            if (stdoutTail.length > 80) stdoutTail.shift();
          }
          const status = await child.status;
          const outputTail = [...stdoutTail, child.stderr()].filter(Boolean).join("\n");

          const reportCases: JvmReportCase[] = [];
          for (const file of await collectJvmXmlFiles(tool.reportDirs)) {
            try {
              reportCases.push(...parseJvmReport(await Deno.readTextFile(file)));
            } catch {
              // Ignore partial reports; missing outcomes are handled below.
            }
          }

          const outcomes = new Map<
            IExternalRuntimeParams["sourcedPickles"][number],
            RuntimeCaseOutcome
          >();
          for (const source of params.sourcedPickles) {
            const report = takeJvmReport(reportCases, source);
            if (report) outcomes.set(source, jvmCaseOutcome(source, report));
          }

          if (outcomes.size === 0) {
            return {
              success: false,
              exception: {
                type: "ProcessExited",
                message: `${tool.command} exited with code ${status.code}\n${
                  outputTail.split(/\r?\n/).slice(-30).join("\n")
                }`,
              },
            };
          }

          return emitRuntimeOutcomes(params, (source) => outcomes.get(source));
        },
      };
    },
  };
}

/** Scala / Cucumber-JVM projects. */
export const scala: Language = {
  findConfig: (root) => firstExisting(root, CONFIG_FILES),

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: (root, signal) => cucumberJvmRuntime(root, signal),
};
