#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env

import { parse } from "npm:yaml@2.9.1";
import { pretty } from "npm:@cucumber/gherkin-utils@13.0.0";
import {
  AstBuilder,
  GherkinClassicTokenMatcher,
  Parser,
} from "npm:@cucumber/gherkin@43.1.1";
import { IdGenerator } from "npm:@cucumber/messages@35.0.0";
import type {
  Feature,
  GherkinDocument,
  Scenario,
  Step,
} from "npm:@cucumber/messages@35.0.0";

type Input = {
  features: {
    title: string;
    description: string;
    usage: string[];
  }[];
};

const loc = (line: number) => ({ line, column: 1 });

function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function build(src: Input): GherkinDocument[] {
  const ids = IdGenerator.incrementing();
  const docs: GherkinDocument[] = [];
  for (const f of src.features) {
    let line = 1;
    const steps = (): Step[] => [
      { id: ids(), location: loc(++line), keyword: "When ", keywordType: undefined, text: "I ..." },
      { id: ids(), location: loc(++line), keyword: "Then ", keywordType: undefined, text: "..." },
    ];
    const scenarios: Scenario[] = f.usage.map((usage) => ({
      id: ids(),
      location: loc(++line),
      keyword: "Scenario",
      name: usage,
      description: "",
      steps: [],
      examples: [],
      tags: [],
    }));
    const description = f.description
      .trimEnd()
      .split("\n")
      .map((l) => `  ${l}`)
      .join("\n");
    line += description.split("\n").length;
    for (const s of scenarios) {
      s.location = loc(++line);
      s.steps = steps();
      line += 2;
    }
    const feature: Feature = {
      location: loc(1),
      tags: [],
      language: "en",
      keyword: "Feature",
      name: f.title,
      description,
      children: scenarios.map((scenario) => ({ scenario })),
    };
    docs.push({ uri: `${slug(f.title)}.feature`, comments: [], feature });
  }
  return docs;
}

function validate(out: string, uri: string): void {
  new Parser(
    new AstBuilder(IdGenerator.uuid()),
    new GherkinClassicTokenMatcher("en"),
  ).parse(out);
}

const specPath = Deno.args[0];
if (!specPath) {
  console.error("usage: generate-feature <spec.yaml>");
  Deno.exit(1);
}
const input = parse(await Deno.readTextFile(specPath)) as Input;
const dir = "features";
await Deno.mkdir(dir, { recursive: true });
for (const doc of build(input)) {
  const out = pretty(doc, "gherkin");
  validate(out, doc.uri);
  await Deno.writeTextFile(`${dir}/${doc.uri}`, out);
  console.log(`${dir}/${doc.uri}`);
}
