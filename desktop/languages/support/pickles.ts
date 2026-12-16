import path from "node:path";
import type { GherkinDocument, Pickle } from "@cucumber/messages";
import type { IExternalRuntimeParams } from "@cucumber/cucumber/api";

export type SourcedPickle = IExternalRuntimeParams["sourcedPickles"][number];

/** `/abs/path/file.feature:12` — how a pickle is identified across runners. */
export function key(root: string, uri: string, line: number): string {
  return `${path.resolve(root, uri)}:${line}`;
}

/** Map gherkin AST node ids (scenarios, example rows, steps) to their line. */
export function astLines(document: GherkinDocument): Map<string, number> {
  const lines = new Map<string, number>();
  const visit = (children: NonNullable<GherkinDocument["feature"]>["children"]) => {
    for (const child of children) {
      const node = child.scenario ?? child.background;
      if (node) {
        lines.set(node.id, node.location.line);
        for (const step of node.steps) lines.set(step.id, step.location.line);
      }
      for (const examples of child.scenario?.examples ?? []) {
        for (const row of examples.tableBody) lines.set(row.id, row.location.line);
      }
      if (child.rule) visit(child.rule.children);
    }
  };
  if (document.feature) visit(document.feature.children);
  return lines;
}

/** Key for a pickle: its file and the line of its scenario (or example row). */
export function pickleKey(root: string, pickle: Pickle, lines: Map<string, number>): string {
  const line = lines.get(pickle.astNodeIds[pickle.astNodeIds.length - 1]) ?? 0;
  return key(root, pickle.uri, line);
}

/** `file:line` arguments selecting exactly these pickles. */
export function locations(pickles: ReadonlyArray<SourcedPickle>): string[] {
  return pickles.map(({ pickle, location }) => `${pickle.uri}:${location.line}`);
}
