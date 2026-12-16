import type {
  IExternalRuntimeFactory,
  IRunConfiguration,
} from "@cucumber/cucumber/api";

/** A step to resolve back to its implementation. */
export interface StepDefinitionQuery {
  /** Feature file path relative to the project root. */
  uri: string;
  /** Scenario / example location line in the feature file. */
  line: number;
  /** Zero-based index of the step within the pickle. */
  stepIndex: number;
  /** Step text (without the keyword). */
  text: string;
}

export interface SourceLocation {
  /** Project-relative source file path. */
  uri: string;
  /** One-based line number, when known. */
  line?: number;
  /** One-based column number, when known. */
  column?: number;
}

/**
 * Files and step locations returned by an adapter for editor/LSP integration.
 * `files` is the language's support/step-definition files; `locations` maps
 * `stepDefinitionQueryKey(query)` to the defining source location.
 */
export interface LanguageDefinitionFiles {
  files: string[];
  locations: Record<string, SourceLocation>;
}

export function stepDefinitionQueryKey(query: StepDefinitionQuery): string {
  return `${query.uri}:${query.line}:${query.stepIndex}`;
}

export interface Language {
  /** Absolute path of the project's cucumber config file, or null if not found. */
  findConfig(root: string): Promise<string | null>;

  /** cucumber-js run configuration describing where the features are. */
  loadConfiguration(root: string, configFile: string): Promise<IRunConfiguration>;

  /** Executes the pickles cucumber-js hands it in the project's own language. */
  runtime(root: string, signal: AbortSignal): IExternalRuntimeFactory;

  /**
   * Return the language's step-definition files and resolve step locations.
   * This is the adapter hook for editor buttons and future LSP integration;
   * each adapter can use its own tooling (dry-run messages, source scanning).
   */
  stepDefinitions(
    root: string,
    configuration: IRunConfiguration,
    queries: readonly StepDefinitionQuery[],
  ): Promise<LanguageDefinitionFiles>;
}
