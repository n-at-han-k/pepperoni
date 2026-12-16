import type {
  GherkinDocument,
  ParseError,
  Pickle,
  Source,
} from "npm:@cucumber/messages@35.0.0";

export type LoadedFeature = {
  uri: string;
  path: string;
  source?: Source;
  gherkinDocument?: GherkinDocument;
  pickles: Pickle[];
  parseErrors: ParseError[];
};

export type TestSuite = {
  root: string;
  features: LoadedFeature[];
};
