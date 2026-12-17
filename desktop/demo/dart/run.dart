import "package:gherkin/gherkin.dart";

import "lib/steps.dart";

Future<void> main() {
  final config = TestConfiguration(
    features: [RegExp(r"^features/.*\.feature$")],
    reporters: [ProgressReporter(), TestRunSummaryReporter()],
    stepDefinitions: [whenI(), then_()],
  );
  return GherkinRunner().execute(config);
}
