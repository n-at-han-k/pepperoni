import "package:gherkin/gherkin.dart";

StepDefinitionGeneric whenI() {
  return when("I ...", (context) async {});
}

StepDefinitionGeneric then_() {
  return then("...", (context) async {});
}
