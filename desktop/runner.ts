import { Writable } from "node:stream";
import {
  type IRunConfiguration,
  loadSources,
  runCucumber,
} from "@cucumber/cucumber/api";
import { generateMessages } from "@cucumber/gherkin";
import type { Envelope } from "@cucumber/messages";
import path from "node:path";
import type { Language } from "./languages/index.ts";
import { astLines } from "./languages/support/pickles.ts";

/** Which tests to run: all when empty. */
export interface Selection {
  /** `file.feature` or `file.feature:line`, relative to the project root */
  paths?: string[];
  /** regexes matched against scenario names */
  names?: string[];
  tags?: string;
}

const discard = new Writable({ write: (_chunk, _enc, done) => done() });

export class Runner {
  #abort?: AbortController;

  private constructor(
    readonly root: string,
    readonly language: Language,
    configuration: IRunConfiguration,
  ) {
    this.configuration = configuration;
  }

  configuration: IRunConfiguration;

  static async open(language: Language, root: string): Promise<Runner> {
    const configFile = await language.findConfig(root);
    if (!configFile) throw new Error(`no cucumber config found in ${root}`);
    return new Runner(root, language, await language.loadConfiguration(root, configFile));
  }

  /** Reload the cucumber configuration after a config file change. */
  async reload(): Promise<void> {
    const configFile = await this.language.findConfig(this.root);
    if (!configFile) throw new Error(`no cucumber config found in ${this.root}`);
    this.configuration = await this.language.loadConfiguration(this.root, configFile);
  }

  /** The tests in the project, as gherkin/pickle/parseError envelopes. */
  async list(selection: Selection = {}): Promise<Envelope[]> {
    const sources = this.#sources(selection);
    const { plan, errors } = await loadSources(sources, { cwd: this.root });
    const wanted = new Set(plan.map((p) => `${p.uri}:${p.location.line}`));
    const uris = [...new Set([...plan.map((p) => p.uri), ...errors.map((e) => e.uri)])];

    const envelopes: Envelope[] = [];
    let nextId = 0;
    for (const uri of uris) {
      let data: string;
      try {
        data = await Deno.readTextFile(path.resolve(this.root, uri));
      } catch {
        continue;
      }
      const batch = generateMessages(data, uri, "text/x.cucumber.gherkin+plain" as never, {
        defaultDialect: sources.defaultDialect ?? "en",
        includeSource: false,
        includeGherkinDocument: true,
        includePickles: true,
        newId: () => String(++nextId),
      });
      const doc = batch.find((e) => e.gherkinDocument)?.gherkinDocument;
      const lines = doc ? astLines(doc) : new Map<string, number>();
      for (const envelope of batch) {
        if (envelope.gherkinDocument) {
          envelopes.push(envelope);
        } else if (envelope.parseError) {
          envelopes.push(envelope);
        } else if (envelope.pickle) {
          const astLine = lines.get(envelope.pickle.astNodeIds[envelope.pickle.astNodeIds.length - 1]);
          const pickleLocLine = envelope.pickle.location?.line;
          const key1 = astLine !== undefined ? `${envelope.pickle.uri}:${astLine}` : undefined;
          const key2 = pickleLocLine !== undefined ? `${envelope.pickle.uri}:${pickleLocLine}` : undefined;
          if ((key1 && wanted.has(key1)) || (key2 && wanted.has(key2))) {
            envelopes.push(envelope);
          }
        }
      }
    }
    return envelopes;
  }

  /** Run the selected tests; every Cucumber Message is passed to `onEnvelope`. */
  async start(selection: Selection, onEnvelope: (envelope: Envelope) => void) {
    if (this.#abort) throw new Error("already running");
    const abort = this.#abort = new AbortController();
    try {
      return await runCucumber(
        {
          ...this.configuration,
          sources: this.#sources(selection),
          formats: { stdout: "summary", files: {}, publish: false, options: {} },
          externalRuntime: this.language.runtime(this.root, abort.signal),
        },
        { cwd: this.root, stdout: discard },
        onEnvelope,
      );
    } finally {
      this.#abort = undefined;
    }
  }

  /** Stop the running tests (kills the language's test process). */
  stop() {
    this.#abort?.abort();
  }

  #sources({ paths, names, tags }: Selection) {
    const sources = this.configuration.sources;
    return {
      ...sources,
      paths: paths?.length ? paths : sources.paths,
      names: names?.length ? names : sources.names,
      tagExpression: [sources.tagExpression, tags].filter(Boolean).map((t) => `(${t})`).join(" and "),
    };
  }
}
