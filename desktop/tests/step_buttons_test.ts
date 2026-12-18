/**
 * The ↗ (open feature) and {} (open step definition) buttons on a step:
 * clicking them must call controls.openFile with the right path/line,
 * and {} must be disabled when no definition resolved.
 */
import {assert, assertEquals} from "jsr:@std/assert";
import {aggregateStatus, OpenButton, stepKeywordClass, StepLabel, StatusIcon} from "../src/tests.tsx";
import {EMPTY_RUN_STATE} from "../src/run_state.ts";
import type {TestView} from "../src/types.ts";
import {Spinner} from "../src/components/spinner.tsx";
import type {RunControls} from "../src/run_controls.ts";
import type {StepView} from "../src/types.ts";

type OpenCall = [path: string, line?: number, column?: number];

function spyControls(calls: OpenCall[]): RunControls {
  return {
    run: () => {},
    stop: () => {},
    setSaveResults: () => {},
    openFile: (path: string, line?: number, column?: number) => {
      calls.push([path, line, column]);
    },
    dispose: () => {},
  } as RunControls;
}

// deno-lint-ignore no-explicit-any
function collect(node: unknown, out: any[] = []): any[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
  } else if (node !== null && typeof node === "object" && "props" in node) {
    // deno-lint-ignore no-explicit-any
    const element = node as any;
    out.push(element);
    collect(element.props?.children, out);
  }
  return out;
}

/** Find a step button by its glyph and fire its rendered <button> onClick. */
function clickStepButton(step: StepView, glyph: string, controls: RunControls) {
  const tree = StepLabel({step, controls, featureUri: "../cucumber/features/a.feature"});
  const button = collect(tree).find((el) => el.type === OpenButton && el.props.children === glyph);
  assert(button, `no ${glyph} button rendered`);
  const rendered = OpenButton(button.props);
  let stopped = false;
  rendered.props.onClick({
    stopPropagation: () => {
      stopped = true;
    },
  });
  return {props: rendered.props, stopped};
}

Deno.test("arrow button opens the feature file at the step line", () => {
  const calls: OpenCall[] = [];
  const {stopped} = clickStepButton(
    {keyword: "Given ", text: "a step", line: 7},
    "↗",
    spyControls(calls),
  );
  assertEquals(stopped, true);
  assertEquals(calls, [["../cucumber/features/a.feature", 7, undefined]]);
});

Deno.test("{} button opens the step definition", () => {
  const calls: OpenCall[] = [];
  const {props, stopped} = clickStepButton(
    {
      keyword: "Given ",
      text: "a step",
      line: 7,
      definition: {uri: "../cucumber/steps/steps.ts", line: 3, column: 5},
    },
    "{}",
    spyControls(calls),
  );
  assertEquals(props.disabled, false);
  assertEquals(stopped, true);
  assertEquals(calls, [["../cucumber/steps/steps.ts", 3, 5]]);
});

Deno.test("step keywords get a colour class; other text stays plain", () => {
  assertEquals(stepKeywordClass("Given "), "gh-given");
  assertEquals(stepKeywordClass("When "), "gh-when");
  assertEquals(stepKeywordClass("Then "), "gh-then");
  assertEquals(stepKeywordClass("And "), "gh-and");
  assertEquals(stepKeywordClass("But "), "");
  assertEquals(stepKeywordClass("Scenario "), "");

  const tree = StepLabel({
    step: {keyword: "Given ", text: 'a cart with "book" priced at 12'},
    controls: undefined,
    featureUri: "features/a.feature",
  });
  const classes = collect(tree).map((el) => String(el.props.className ?? ""));
  assert(classes.some((c) => c.includes("gh-given")), classes.join("|"));
  assert(!classes.some((c) => c.includes("gh-string") || c.includes("gh-number")), classes.join("|"));
});

Deno.test("StepLabel renders the jump-to-error row id", () => {
  const tree = StepLabel({
    step: {keyword: "Given ", text: "a step"},
    controls: undefined,
    featureUri: "features/a.feature",
    id: "step-row-features/a.feature:3-0",
  });
  assertEquals(tree.props.id, "step-row-features/a.feature:3-0");
});

Deno.test("status is an icon at the left of the label", () => {
  const passed = StatusIcon({state: {status: "passed", durationMs: 3}});
  assertEquals(passed.props.className, "status-icon status-passed");
  assertEquals(passed.props.children, "✓");
  assertEquals(passed.props.title, "passed · 3ms");

  const failed = StatusIcon({state: {status: "failed", message: "boom"}});
  assertEquals(failed.props.children, "✗");

  // Running shows a spinner instead of a glyph.
  const running = StatusIcon({state: {status: "running"}});
  assertEquals(running.props.className, "status-icon status-running");
  assertEquals(running.props.children.type, Spinner);

  // No state yet: pending icon in the reserved slot.
  const empty = StatusIcon({});
  assertEquals(empty.props.className, "status-icon status-pending");
  assertEquals(empty.props.children, "○");

  // In a step label the icon comes before the keyword.
  const tree = StepLabel({
    step: {keyword: "Given ", text: "a step"},
    state: {status: "passed"},
    controls: undefined,
    featureUri: "features/a.feature",
  });
  const flat = collect(tree);
  const iconIndex = flat.findIndex((el) => el.type === StatusIcon);
  const kwIndex = flat.findIndex((el) => String(el.props.className ?? "").includes("kw"));
  assert(iconIndex >= 0 && kwIndex > iconIndex, `icon ${iconIndex} kw ${kwIndex}`);
});

Deno.test("feature/directory status aggregates descendant scenarios", () => {
  const test = (line: number): TestView => ({
    feature: "A",
    uri: "features/a.feature",
    line,
    name: `s${line}`,
    tags: [],
    steps: [],
  });
  const runWith = (statuses: Record<string, string>) => ({
    ...EMPTY_RUN_STATE,
    tests: Object.fromEntries(
      Object.entries(statuses).map(([line, status]) => [
        `features/a.feature:${line}`,
        {status, steps: {}},
      ]),
    ),
  });
  const agg = (statuses: Record<string, string>) =>
    // deno-lint-ignore no-explicit-any
    aggregateStatus([test(3), test(7)], runWith(statuses) as any)?.status;
  assertEquals(agg({}), undefined);
  assertEquals(agg({"3": "passed", "7": "passed"}), "passed");
  assertEquals(agg({"3": "passed", "7": "failed"}), "failed");
  assertEquals(agg({"3": "failed", "7": "running"}), "running");
  assertEquals(agg({"3": "undefined"}), "failed");
  assertEquals(agg({"3": "skipped", "7": "pending"}), "skipped");
});

Deno.test("{} button is disabled and opens nothing without a definition", () => {
  const calls: OpenCall[] = [];
  const {props} = clickStepButton(
    {keyword: "Given ", text: "a step", line: 7},
    "{}",
    spyControls(calls),
  );
  assertEquals(props.disabled, true);
  assertEquals(calls, []);
});
