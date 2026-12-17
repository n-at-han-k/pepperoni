import type {
  IExternalRuntimeFactory,
  IRunConfiguration,
} from "@cucumber/cucumber/api";

export interface Language {
  /** Absolute path of the project's cucumber config file, or null if not found. */
  findConfig(root: string): Promise<string | null>;

  /** cucumber-js run configuration describing where the features are. */
  loadConfiguration(root: string, configFile: string): Promise<IRunConfiguration>;

  /** Executes the pickles cucumber-js hands it in the project's own language. */
  runtime(root: string, signal: AbortSignal): IExternalRuntimeFactory;
}
