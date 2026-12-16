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
  uri: string;
  line: number;
  name: string;
  tags: string[];
  steps: StepView[];
}
