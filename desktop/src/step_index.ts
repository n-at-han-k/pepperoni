import {
  ExpressionBuilder,
  type ExpressionBuilderResult,
  type LanguageName,
  type Source,
} from "@cucumber/language-service";
import { WasmParserAdapter } from "@cucumber/language-service/wasm";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { StepDefinitionLocation } from "./types.ts";

const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "patches",
  "result",
  ".direnv",
  "vendor",
  "testdata",
  "target",
  "bin",
  "obj",
  "build",
  ".gradle",
  ".venv",
  "venv",
  "__pycache__",
]);

const JS_TS_EXTENSIONS: Record<string, LanguageName> = {
  ".js": "javascript",
  ".cjs": "javascript",
  ".mjs": "javascript",
  ".jsx": "javascript",
  ".ts": "tsx",
  ".cts": "tsx",
  ".mts": "tsx",
  ".tsx": "tsx",
};

const GLUE_EXTENSIONS_BY_LANGUAGE: Record<string, Record<string, LanguageName>> = {
  javascript: JS_TS_EXTENSIONS,
  typescript: JS_TS_EXTENSIONS,
  ruby: { ".rb": "ruby" },
  go: { ".go": "go" },
  java: { ".java": "java" },
  scala: { ".scala": "scala" },
  kotlin: { ".kt": "kotlin" },
  csharp: { ".cs": "c_sharp" },
  php: { ".php": "php" },
  python: { ".py": "python" },
  rust: { ".rs": "rust" },
};

function wasmDirectory(): string {
  const configured = Deno.env.get("PEPPERONI_WASM_DIR")?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const resolved = import.meta.resolve("@cucumber/language-service/wasm");
  return fileURLToPath(new URL(".", resolved)).replace(/\/+$/, "");
}

function isGlueFile(languageName: string, relativePath: string): boolean {
  const extensions = GLUE_EXTENSIONS_BY_LANGUAGE[languageName];
  if (!extensions) return false;
  const ext = path.extname(path.basename(relativePath).toLowerCase());
  return ext in extensions;
}

/** Minimal glob → RegExp (`**`, `*`, `?`), mirroring the LSP's glue patterns. */
function globToRegExp(glob: string): RegExp {
  const normalized = glob.split(path.sep).join("/");
  let source = "^";
  for (let i = 0; i < normalized.length;) {
    if (normalized.startsWith("**/", i)) {
      source += "(?:.*/)?";
      i += 3;
    } else if (normalized.startsWith("**", i)) {
      source += ".*";
      i += 2;
    } else if (normalized[i] === "*") {
      source += "[^/]*";
      i++;
    } else if (normalized[i] === "?") {
      source += "[^/]";
      i++;
    } else {
      source += normalized[i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
      i++;
    }
  }
  return new RegExp(`${source}$`);
}

async function findGlueFiles(
  root: string,
  languageName: string,
  glueGlobs?: readonly string[],
): Promise<string[]> {
  const patterns = (glueGlobs ?? []).filter((pattern) => pattern.length > 0);
  const matchers = patterns.map((pattern) => ({
    pattern: pattern.split(path.sep).join("/"),
    regex: globToRegExp(pattern),
  }));
  const dirs = new Set<string>();
  if (matchers.length > 0) {
    for (const {pattern} of matchers) {
      const base = pattern.split("*")[0];
      dirs.add(path.isAbsolute(pattern) ? path.dirname(base) : path.resolve(root, path.dirname(base)));
    }
  } else {
    dirs.add(root);
  }
  const files = new Set<string>();
  const scan = async (dir: string): Promise<void> => {
    let entries: Deno.DirEntry[];
    try {
      entries = [];
      for await (const entry of Deno.readDir(dir)) entries.push(entry);
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory) {
        if (IGNORED_SEGMENTS.has(entry.name)) continue;
        await scan(full);
      } else if (entry.isFile) {
        const relative = path.relative(root, full);
        if (!isGlueFile(languageName, relative)) continue;
        if (matchers.length > 0) {
          const posixFull = full.split(path.sep).join("/");
          const posixRelative = relative.split(path.sep).join("/");
          const matched = matchers.some(({pattern, regex}) =>
            regex.test(path.isAbsolute(pattern) ? posixFull : posixRelative)
          );
          if (!matched) continue;
        }
        files.add(full);
      }
    }
  };
  for (const dir of dirs) await scan(dir);
  return [...files].sort();
}

/** Step-definition index backed by @cucumber/language-service (tree-sitter WASM). */
export class StepIndex {
  readonly #root: string;
  readonly #languageName: string;
  readonly #glueGlobs?: readonly string[];
  #builder?: ExpressionBuilder;
  #result?: ExpressionBuilderResult;
  #cache = new Map<string, StepDefinitionLocation | undefined>();

  private constructor(root: string, languageName: string, glueGlobs?: readonly string[]) {
    this.#root = root;
    this.#languageName = languageName;
    this.#glueGlobs = glueGlobs;
  }

  static async open(
    root: string,
    languageName: string,
    glueGlobs?: readonly string[],
  ): Promise<StepIndex> {
    const index = new StepIndex(root, languageName, glueGlobs);
    try {
      const adapter = new WasmParserAdapter(wasmDirectory());
      await adapter.init();
      index.#builder = new ExpressionBuilder(adapter);
      await index.rebuild();
    } catch (error) {
      console.error(
        `pepperoni: failed to initialize language service: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
    return index;
  }

  async rebuild(): Promise<void> {
    this.#cache.clear();
    if (!this.#builder) return;
    const extensions = GLUE_EXTENSIONS_BY_LANGUAGE[this.#languageName];
    if (!extensions) {
      this.#result = undefined;
      return;
    }
    const files = await findGlueFiles(this.#root, this.#languageName, this.#glueGlobs);
    const sources: Source<LanguageName>[] = [];
    for (const file of files) {
      try {
        const content = await Deno.readTextFile(file);
        const ext = path.extname(file).toLowerCase();
        sources.push({
          languageName: extensions[ext],
          uri: pathToFileURL(file).href,
          content,
        });
      } catch {
        // File disappeared between scan and read.
      }
    }
    try {
      this.#result = this.#builder.build(sources, []);
      for (const error of this.#result.errors) {
        console.error(`pepperoni: step definition parse error: ${error.message}`);
      }
    } catch (error) {
      console.error(
        `pepperoni: failed to index step definitions: ${
          error instanceof Error ? error.message : error
        }`,
      );
      this.#result = undefined;
    }
  }

  find(stepText: string): StepDefinitionLocation | undefined {
    if (this.#cache.has(stepText)) return this.#cache.get(stepText);
    let location: StepDefinitionLocation | undefined;
    try {
      for (const link of this.#result?.expressionLinks ?? []) {
        if (!link.expression.match(stepText)) continue;
        const target = fileURLToPath(link.locationLink.targetUri);
        const start = link.locationLink.targetSelectionRange.start;
        location = {
          uri: path.relative(this.#root, target).split(path.sep).join("/"),
          line: start.line + 1,
          column: start.character + 1,
        };
        break;
      }
    } catch {
      location = undefined;
    }
    this.#cache.set(stepText, location);
    return location;
  }
}
