/**
 * Gherkin syntax highlighting in the test tree: tokenization of step
 * text (strings, numbers, outline placeholders), keyword classes by
 * phase, and that StepLabel actually emits the highlighted spans.
 */
import {assert, assertEquals} from "jsr:@std/assert";
import {
  GherkinText,
  headingLabel,
  keywordClass,
  tokenizeGherkin,
} from "../src/components/gherkin.tsx";
import {StepLabel} from "../src/tests.tsx";

Deno.test("tokenize: quoted strings and numbers highlighted, rest plain", () => {
  assertEquals(tokenizeGherkin('a registered user "ada@example.com" priced at 12'), [
    {kind: "text", text: "a registered user "},
    {kind: "string", text: '"ada@example.com"'},
    {kind: "text", text: " priced at "},
    {kind: "number", text: "12"},
  ]);
});

Deno.test("tokenize: numbers and placeholders inside quotes stay strings", () => {
  assertEquals(tokenizeGherkin('total is "15 for <n> items"'), [
    {kind: "text", text: "total is "},
    {kind: "string", text: '"15 for <n> items"'},
  ]);
});

Deno.test("tokenize: outline placeholders and decimals", () => {
  assertEquals(tokenizeGherkin("I add <n> apples at 1.50 each"), [
    {kind: "text", text: "I add "},
    {kind: "param", text: "<n>"},
    {kind: "text", text: " apples at "},
    {kind: "number", text: "1.50"},
    {kind: "text", text: " each"},
  ]);
});

Deno.test("tokenize: digits inside words and apostrophes stay plain", () => {
  assertEquals(tokenizeGherkin("don't use abc123 or x1"), [
    {kind: "text", text: "don't use abc123 or x1"},
  ]);
  assertEquals(tokenizeGherkin(""), [{kind: "text", text: ""}]);
});

Deno.test("keywordClass colours by phase and heading", () => {
  assertEquals(keywordClass("Given "), "gh-kw gh-kw-given");
  assertEquals(keywordClass("when"), "gh-kw gh-kw-when");
  assertEquals(keywordClass("Then "), "gh-kw gh-kw-then");
  assertEquals(keywordClass("And "), "gh-kw gh-kw-and");
  assertEquals(keywordClass("* "), "gh-kw gh-kw-and");
  assertEquals(keywordClass("Scenario Outline"), "gh-kw gh-kw-heading");
  assertEquals(keywordClass("Feature:"), "gh-kw gh-kw-heading");
  assertEquals(keywordClass("Etant donné "), "gh-kw");
});

Deno.test("headingLabel normalizes AST keywords to display form", () => {
  assertEquals(headingLabel("Scenario"), "Scenario: ");
  assertEquals(headingLabel("Scenario Outline: "), "Scenario Outline: ");
  assertEquals(headingLabel(""), "");
});

// deno-lint-ignore no-explicit-any
function collect(node: unknown, out: any[] = []): any[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
  } else if (node !== null && typeof node === "object" && "props" in node) {
    // deno-lint-ignore no-explicit-any
    const element = node as any;
    out.push(element);
    // Expand function components (GherkinText/OpenButton) so their
    // rendered spans appear in the walk.
    if (typeof element.type === "function") collect(element.type(element.props), out);
    else collect(element.props?.children, out);
  }
  return out;
}

Deno.test("StepLabel highlights the keyword, strings and doc string", () => {
  const tree = StepLabel({
    step: {
      keyword: "Given ",
      text: 'a user "ada@example.com" with 2 items',
      docString: '{\n  "name": "ada"\n}',
      rows: [["<n>", "3"]],
    },
    controls: undefined,
    featureUri: "features/a.feature",
  });
  const classes = collect(tree).map((el) => String(el.props.className ?? ""));
  assert(classes.some((c) => c.includes("gh-kw-given")), classes.join("|"));
  assert(classes.some((c) => c.includes("gh-string")), classes.join("|"));
  assert(classes.some((c) => c.includes("gh-number")), classes.join("|"));
  assert(classes.some((c) => c.includes("gh-punct")), classes.join("|"));
  assert(classes.some((c) => c.includes("gh-param")), classes.join("|"));

  // GherkinText renders the string token as a gh-string span.
  const rendered = collect(GherkinText({text: 'say "hi" 42'}));
  const span = rendered.find((el) => el.props.className?.includes("gh-string"));
  assertEquals(span?.props.children, '"hi"');
});
