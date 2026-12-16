import { Writable } from "node:stream";
import {
  type IRunConfiguration,
  loadSources,
  runCucumber,
} from "@cucumber/cucumber/api";
import type { Envelope } from "@cucumber/messages";
import type { Language } from "./languages/index.ts";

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
    readonly configuration: IRunConfiguration,
  ) {}

  static async open(language: Language, root: string): Promise<Runner> {
    const configFile = await language.findConfig(root);
    if (!configFile) throw new Error(`no cucumber config found in ${root}`);
    return new Runner(root, language, await language.loadConfiguration(root, configFile));
  }

  /** The tests in the project, as gherkin/pickle envelopes. */
  async list(selection: Selection = {}) {
    return await loadSources(this.#sources(selection), { cwd: this.root });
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
