/** View models for the test list page. */

export interface StepView {
  keyword: string;
  text: string;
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
