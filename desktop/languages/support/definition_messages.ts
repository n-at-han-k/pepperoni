import type { Envelope, GherkinDocument, Pickle, TestCase } from "@cucumber/messages";
import path from "node:path";
import type {
  LanguageDefinitionFiles,
  SourceLocation,
  StepDefinitionQuery,
} from "../types.ts";
import { stepDefinitionQueryKey } from "../types.ts";
import { astLines } from "./pickles.ts";
import { type Child, parseJson } from "./process.ts";

function relativeUri(root: string, uri: string): string {
  const relative = path.relative(root, path.resolve(root, uri));
  return relative.split(path.sep).join("/");
}

/**
 * Read a dry-run Cucumber Messages stream from an external runner and map its
 * stepDefinition/testCase/testStep envelopes back to our step queries.
 */
export async function collectStepDefinitions(
  root: string,
  child: Child,
  queries: readonly StepDefinitionQuery[],
): Promise<LanguageDefinitionFiles> {
  const files = new Set<string>();
  const stepDefinitions = new Map<string, SourceLocation>();
  const documents = new Map<string, GherkinDocument>();
  const pickles = new Map<string, Pickle>();
  const testCases: TestCase[] = [];

  for await (const line of { [Symbol.asyncIterator]: () => child.lines }) {
    const envelope = parseJson<Envelope>(line);
    if (!envelope) continue;
    if (envelope.gherkinDocument?.uri) {
      documents.set(envelope.gherkinDocument.uri, envelope.gherkinDocument);
    }
    if (envelope.pickle) pickles.set(envelope.pickle.id, envelope.pickle);
    if (envelope.testCase) testCases.push(envelope.testCase);
    if (envelope.stepDefinition) {
      const source = envelope.stepDefinition.sourceReference;
      if (source?.uri) {
        const location: SourceLocation = {
          uri: relativeUri(root, source.uri),
          line: source.location?.line,
          column: source.location?.column,
        };
        stepDefinitions.set(envelope.stepDefinition.id, location);
        files.add(location.uri);
      }
    }
    if (envelope.hook?.sourceReference?.uri) {
      files.add(relativeUri(root, envelope.hook.sourceReference.uri));
    }
    if (envelope.parameterType?.sourceReference?.uri) {
      files.add(relativeUri(root, envelope.parameterType.sourceReference.uri));
    }
  }
  await child.status;

  const queriesByFeature = new Map<string, StepDefinitionQuery[]>();
  for (const query of queries) {
    const group = queriesByFeature.get(query.uri) ?? [];
    group.push(query);
    queriesByFeature.set(query.uri, group);
  }

  const locations: Record<string, SourceLocation> = {};
  for (const testCase of testCases) {
    const pickle = pickles.get(testCase.pickleId);
    if (!pickle) continue;
    const document = documents.get(pickle.uri);
    const lines = document ? astLines(document) : new Map<string, number>();
    const astLine = lines.get(pickle.astNodeIds[pickle.astNodeIds.length - 1]);
    const scenarioLines = new Set<number>();
    if (pickle.location?.line) scenarioLines.add(pickle.location.line);
    if (astLine) scenarioLines.add(astLine);

    const matchingQueries = (queriesByFeature.get(pickle.uri) ?? []).filter((query) =>
      scenarioLines.has(query.line)
    );
    if (matchingQueries.length === 0) continue;

    for (const testStep of testCase.testSteps) {
      if (!testStep.pickleStepId) continue;
      const stepIndex = pickle.steps.findIndex((step) => step.id === testStep.pickleStepId);
      if (stepIndex < 0) continue;
      const definitionId = testStep.stepDefinitionIds?.[0];
      if (!definitionId) continue;
      const source = stepDefinitions.get(definitionId);
      if (!source) continue;
      for (const query of matchingQueries) {
        if (query.stepIndex === stepIndex) {
          locations[stepDefinitionQueryKey(query)] = source;
        }
      }
    }
  }

  return { files: [...files].sort(), locations };
}
