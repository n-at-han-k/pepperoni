/** View models for the test list page. */

export interface StepDefinitionLocation {
  uri: string;
  line?: number;
  column?: number;
}

export interface StepView {
  keyword: string;
  text: string;
  /** One-based line in the feature file, when known. */
  line?: number;
  /** Where the language adapter resolved this step's implementation. */
  definition?: StepDefinitionLocation;
  docString?: string;
  rows?: string[][];
}

export interface TestView {
  feature: string;
  /** Feature keyword as in the source (e.g. "Feature"), when known. */
  featureKeyword?: string;
  uri: string;
  line: number;
  /** Scenario keyword as in the source (e.g. "Scenario Outline"), when known. */
  keyword?: string;
  name: string;
  tags: string[];
  steps: StepView[];
}
