import { generateMessages } from "npm:@cucumber/gherkin@43.1.1";
import { IdGenerator, SourceMediaType } from "npm:@cucumber/messages@35.0.0";
import path from "node:path";
import type { LoadedFeature, TestSuite } from "./types.ts";

async function walk(directory: string, files: string[]): Promise<void> {
  for await (const entry of Deno.readDir(directory)) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory) await walk(entryPath, files);
    else if (entry.isFile) files.push(entryPath);
  }
}

export async function loadTests(root: string): Promise<TestSuite> {
  const featuresDir = path.join(root, "cucumber", "features");
  const files: string[] = [];
  try {
    await walk(featuresDir, files);
  } catch {
    return { root, features: [] };
  }
  files.sort();
  const newId = IdGenerator.uuid();
  const features: LoadedFeature[] = [];
  for (const file of files) {
    if (!file.endsWith(".feature") && !file.endsWith(".feature.md")) continue;
    const uri = path.relative(root, file).split(path.sep).join("/");
    const data = await Deno.readTextFile(file);
    const mediaType = uri.endsWith(".md")
      ? SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_MARKDOWN
      : SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN;
    const feature: LoadedFeature = {
      uri,
      path: file,
      pickles: [],
      parseErrors: [],
    };
    for (
      const envelope of generateMessages(data, uri, mediaType, {
        defaultDialect: "en",
        includeSource: true,
        includeGherkinDocument: true,
        includePickles: true,
        newId,
      })
    ) {
      if (envelope.source) feature.source = envelope.source;
      if (envelope.gherkinDocument) feature.gherkinDocument = envelope.gherkinDocument;
      if (envelope.pickle) feature.pickles.push(envelope.pickle);
      if (envelope.parseError) feature.parseErrors.push(envelope.parseError);
    }
    features.push(feature);
  }
  return { root, features };
}
