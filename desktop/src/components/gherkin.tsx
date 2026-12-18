/**
 * Minimal Gherkin syntax highlighting for the test tree display.
 *
 * Tokenizes the plain text we already show (step text, scenario/feature
 * names, doc strings, table cells) into quoted strings, numbers and
 * `<outline>` placeholders, and colours keywords by phase. No parser or
 * extra dependency: the AST in project_app.ts already supplies the
 * keywords; this only colours spans of text.
 */

export type GherkinTokenKind = "text" | "string" | "number" | "param";

export interface GherkinToken {
  kind: GherkinTokenKind;
  text: string;
}

// Quoted string first so numbers/placeholders inside quotes stay strings
// (double quotes only — single quotes would misfire on apostrophes);
// `<...>` for Scenario Outline placeholders; standalone numbers last
// (\b keeps "abc123" and "x1" plain).
const TOKEN_RE = /"[^"\n]*"|<[^>\n]+>|\b\d+(?:\.\d+)?\b/g;

/** Split Gherkin display text into plain/highlighted tokens. */
export function tokenizeGherkin(text: string): GherkinToken[] {
  const tokens: GherkinToken[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN_RE)) {
    const index = match.index;
    if (index > last) tokens.push({ kind: "text", text: text.slice(last, index) });
    const value = match[0];
    const kind: GherkinTokenKind = value.startsWith("<")
      ? "param"
      : value.startsWith('"')
        ? "string"
        : "number";
    tokens.push({ kind, text: value });
    last = index + value.length;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) });
  return tokens.length ? tokens : [{ kind: "text", text }];
}

const TOKEN_CLASS: Record<GherkinTokenKind, string | undefined> = {
  text: undefined,
  string: "gh gh-string",
  number: "gh gh-number",
  param: "gh gh-param",
};

/** Render Gherkin text with strings/numbers/placeholders highlighted. */
export function GherkinText({ text }: { text: string }) {
  return (
    <>
      {tokenizeGherkin(text).map((token, i) => {
        const className = TOKEN_CLASS[token.kind];
        return className
          ? (
            <span key={i} className={className}>
              {token.text}
            </span>
          )
          : token.text;
      })}
    </>
  );
}

/** CSS class for a Gherkin keyword, coloured by the phase it signals. */
export function keywordClass(keyword: string): string {
  switch (keyword.trim().toLowerCase().replace(/:$/, "")) {
    case "given":
      return "gh-kw gh-kw-given";
    case "when":
      return "gh-kw gh-kw-when";
    case "then":
      return "gh-kw gh-kw-then";
    case "and":
    case "but":
    case "*":
      return "gh-kw gh-kw-and";
    case "feature":
    case "background":
    case "scenario":
    case "scenario outline":
    case "example":
    case "examples":
    case "rule":
      return "gh-kw gh-kw-heading";
    default:
      return "gh-kw";
  }
}

/** Heading keyword as displayed: "Scenario" / "Scenario:" -> "Scenario: ". */
export function headingLabel(keyword: string): string {
  const trimmed = keyword.trim().replace(/:\s*$/, "");
  return trimmed ? `${trimmed}: ` : "";
}
